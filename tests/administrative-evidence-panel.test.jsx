import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AdministrativeEvidencePanel } from "../src/components/AdministrativeEvidencePanel.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { formatGroupMoment } from "../src/lib/i18n/zonedDates.js";
import { afterRenderingUpdate, enableFocusFixup } from "./helpers/focusFixup.js";
import { expectHeldWriteFocus, expectOneWriteFromOneTick } from "./helpers/busyWriteFocus.js";
import { expectRefusedEveryWay } from "./helpers/blockedPress.js";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

const DESK = {
  fieldNoteBlocks: [
    { id: "block-1", issueKey: "staffing", sourceTitle: "Listening session", sourceType: "interview", provenance: "Recorded with consent", annotation: "Confirm the date", packetState: "draft", body: "Overnight vacancies remain open." },
    { id: "block-2", issueKey: "Safety Review", sourceTitle: "Inspection log", sourceType: "document", provenance: "Authorized inspection record", annotation: "", packetState: "included", body: "The inspection identified a damaged guard." },
  ],
  packets: [
    { id: "packet-1", issueKey: "staffing", title: "Staffing packet", body: "Assembled staffing evidence", status: "draft" },
    { id: "packet-2", issueKey: "safety", title: "Safety packet", body: "Assembled safety evidence", status: "review_ready" },
  ],
  actions: [
    { targetKind: "field_note_block", actionKey: "include", label: "Include field note" },
    { targetKind: "field_note_block", actionKey: "exclude", label: "Exclude field note" },
    { targetKind: "field_note_packet", actionKey: "mark_review_ready", label: "Mark packet review ready" },
    { targetKind: "member_case", actionKey: "case_record_review", label: "Record issue review" },
  ],
  actionTargets: [{ targetKind: "member_case", id: "case-1", label: "UG-001 · Schedule issue" }],
  history: [
    { id: "run-1", actionKey: "mark_review_ready", targetKind: "field_note_packet", targetId: "packet-2", targetLabel: "Safety packet", note: "Reviewed", previousState: { status: "draft" }, resultingState: { status: "review_ready" }, actorLabel: "Sam Admin", createdAt: "2026-08-30T12:30:00Z" },
    { id: "run-2", actionKey: "include", targetKind: "field_note_block", targetId: "block-1", targetLabel: "staffing · Listening session", note: "", previousState: { packetState: "draft" }, resultingState: { packetState: "included" }, actorLabel: "Alex Admin", createdAt: "2026-08-30T12:00:00Z" },
  ],
  hasNext: { notes: true, actions: true },
};

function makeApi(overrides = {}) {
  return {
    loadAdministrativeEvidence: vi.fn().mockResolvedValue(DESK),
    addFieldNoteEvidence: vi.fn().mockResolvedValue({ created: true }),
    draftFieldNotePacket: vi.fn().mockResolvedValue({ created: true }),
    executeAdministrativeObjectAction: vi.fn().mockResolvedValue({ created: true }),
    ...overrides,
  };
}

function renderPanel(api, lang = "en") {
  return render(<LanguageProvider lang={lang}><AdministrativeEvidencePanel api={api} /></LanguageProvider>);
}

// Testing Library collapses the non-breaking spaces ICU puts in "a. m."; match that.
// Since #9530 the stamp names its group's zone and carries no seconds.
// #12881 (U01-R2-35): a history entry's title is one sentence that ends with
// what was acted on ("Kind · name").
function historySubject(subject) {
  return (content, element) => element?.tagName === "STRONG" && content.endsWith(`: ${subject}`);
}

function stampText(lang, iso) {
  return formatGroupMoment(iso, lang).replace(/\s+/g, " ");
}

describe("administrative evidence panel", () => {
  // #15855: a case is chosen by its reference, type and step in the reader's
  // language; its topic shows only where the server says this reader may see it.
  it.each([
    ["en", "Action Lab", "UG-002 · Discipline · Step 2"],
    ["es", "Laboratorio de acciones", "UG-002 · Disciplina · Paso 2"],
  ])("offers a case by reference, type and step, and a shown topic as it is (%s)", async (lang, tab, neutral) => {
    const parts = { targetKind: "member_case", caseType: "Discipline", step: "Step 2" };
    const actionTargets = [
      { ...parts, id: "case-2", reference: "UG-002", label: "UG-002 · Discipline · Step 2", title: "Discipline · Step 2", topicShown: false },
      { ...parts, id: "case-3", reference: "UG-003", label: "UG-003 · Schedule issue", title: "Schedule issue", topicShown: true },
      { targetKind: "member_case", id: "case-4", label: "UG-004 · Older server" },
    ];
    renderPanel(makeApi({ loadAdministrativeEvidence: vi.fn().mockResolvedValue({ ...DESK, actionTargets }) }), lang);
    fireEvent.click(await screen.findByRole("button", { name: tab }));
    const [action, target] = await screen.findAllByRole("combobox");
    fireEvent.change(action, { target: { value: "case_record_review" } });
    const options = within(target).getAllByRole("option").filter((option) => option.value);
    expect(options.map((option) => [option.value, option.textContent])).toEqual([
      ["case-2", neutral], ["case-3", "UG-003 · Schedule issue"], ["case-4", "UG-004 · Older server"],
    ]);
  });

  it.each([
    ["en", "Topic"],
    ["es", "Tema"],
  ])("shows a readable topic on Field Notes and packet choices (%s)", async (lang, issue) => {
    const storedTopic = "riverbend-ventilation-2026";
    const named = { ...DESK.fieldNoteBlocks[1], issueKey: storedTopic };
    const desk = { ...DESK, fieldNoteBlocks: [named], packets: [{ ...DESK.packets[0], issueKey: storedTopic }] };
    const api = makeApi({ loadAdministrativeEvidence: vi.fn().mockResolvedValue(desk) });
    const { container } = renderPanel(api, lang);
    expect(await screen.findByText("Riverbend ventilation 2026 · Inspection log")).toBeVisible();
    // #12826 (U01-90): the packet's state is a chip beside its topic.
    expect(screen.getByText("Riverbend ventilation 2026", { selector: ".xus-meta" })).toBeVisible();
    expect(screen.getAllByText(/^(Draft|Borrador)$/u, { selector: ".sg-chip" }).length).toBeGreaterThan(0);
    const choice = screen.getByRole("combobox", { name: issue });
    expect(within(choice).getByRole("option", { name: "Riverbend ventilation 2026" })).toHaveValue(storedTopic);
    expect(container.textContent).not.toContain(storedTopic);
  });

  it.each([
    ["en", "Unavailable"],
    ["es", "No disponible"],
  ])("labels unfamiliar source types and packet states in %s", async (lang, unavailable) => {
    const block = { ...DESK.fieldNoteBlocks[0], sourceType: "future_source_type", packetState: "constructor" };
    renderPanel(makeApi({ loadAdministrativeEvidence: vi.fn().mockResolvedValue({ ...DESK, fieldNoteBlocks: [block] }) }), lang);
    const row = (await screen.findByText("staffing · Listening session")).closest(".xus-row");
    expect(within(row).getByText(unavailable, { selector: ".xus-meta" })).toBeVisible();
    expect(within(row).getByText(unavailable, { selector: ".sg-chip" })).toHaveClass("sg-chip--neutral");
    expect(row).not.toHaveTextContent(/future_source_type|function Object\(\) \{ \[native code\] \}/);
  });

  it("distinguishes two packet topics whose readable labels would match", async () => {
    const keyed = { ...DESK.fieldNoteBlocks[1], issueKey: "safety-review" };
    const named = { ...keyed, id: "named", issueKey: "Safety review" };
    const desk = { ...DESK, fieldNoteBlocks: [keyed, named] };
    renderPanel(makeApi({ loadAdministrativeEvidence: vi.fn().mockResolvedValue(desk) }));
    const choice = await screen.findByRole("combobox", { name: "Topic" });
    expect(within(choice).getByRole("option", { name: "safety-review" })).toHaveValue(keyed.issueKey);
    expect(within(choice).getByRole("option", { name: "Safety review" })).toHaveValue(named.issueKey);
  });

  // Record 12881 (U01-89, U01-93): a saved card lists its facts without the
  // form's wording, and a topic slug keeps its short forms in capitals.
  it.each([
    ["en", "Provenance", "Explanation", /Source provenance|\(optional\)/],
    ["es", "Procedencia", "Explicación", /Procedencia de la fuente|\(opcional\)/],
  ])("lists a saved card's facts without the form's labels in %s", async (lang, provenance, explanation, formWording) => {
    const slugged = { ...DESK.fieldNoteBlocks[0], issueKey: "ot-mandates-2025" };
    renderPanel(makeApi({ loadAdministrativeEvidence: vi.fn().mockResolvedValue({ ...DESK, fieldNoteBlocks: [slugged] }) }), lang);
    const row = (await screen.findByText("OT mandates 2025 · Listening session")).closest(".xus-row");
    const facts = row.querySelector("dl.xus-evidence-facts");
    expect([...facts.querySelectorAll("dt")].map((node) => node.textContent)).toEqual([provenance, explanation]);
    expect([...facts.querySelectorAll("dd")].map((node) => node.textContent)).toEqual(["Recorded with consent", "Confirm the date"]);
    expect(row.querySelector(".xus-rowmain")).not.toHaveTextContent(formWording);
  });

  it("leaves out the explanation fact when a card has none", async () => {
    renderPanel(makeApi());
    const row = (await screen.findByText("Safety Review · Inspection log")).closest(".xus-row");
    expect([...row.querySelectorAll("dl.xus-evidence-facts dt")].map((node) => node.textContent)).toEqual(["Provenance"]);
  });

  it.each([
    ["en", "Draft packet", "Topic", "Packet title", "Include evidence for an issue before drafting a packet.", "Choose an issue for the packet.", "Enter a title for the packet."],
    ["es", "Crear borrador", "Tema", "Título del paquete", "Incluye evidencia de un asunto antes de crear un borrador.", "Elige un asunto para el paquete.", "Escribe un título para el paquete."],
  ])("explains blocked packet drafts in %s", async (lang, label, issue, title, noEvidence, noIssue, noTitle) => {
    const current = { ...DESK, fieldNoteBlocks: [], actionTargets: [] };
    const api = makeApi({ loadAdministrativeEvidence: vi.fn().mockResolvedValue(current) });
    const acted = () => api.draftFieldNotePacket.mock.calls.length > 0;
    const view = renderPanel(api, lang);
    let button = await screen.findByRole("button", { name: label });
    expect(button).toHaveAccessibleDescription(noEvidence);
    expect(button.nextElementSibling).toBeVisible();
    expectRefusedEveryWay(button, noEvidence, acted);
    view.unmount();
    current.fieldNoteBlocks = DESK.fieldNoteBlocks;
    renderPanel(api, lang);
    button = await screen.findByRole("button", { name: label });
    expect(button).toHaveAccessibleDescription(noIssue);
    expectRefusedEveryWay(button, noIssue, acted);
    fireEvent.change(within(button.form).getByLabelText(issue), { target: { value: "Safety Review" } });
    fireEvent.change(screen.getByLabelText(title), { target: { value: "   " } });
    expect(button).toHaveAccessibleDescription(noTitle);
    expectRefusedEveryWay(button, noTitle, acted);
    fireEvent.change(screen.getByLabelText(title), { target: { value: "Draft packet title" } });
    fireEvent.click(button);
    await waitFor(() => expect(api.draftFieldNotePacket).toHaveBeenCalledExactlyOnceWith("Safety Review", "Draft packet title"));

    const es = lang === "es";
    fireEvent.click(screen.getByRole("button", { name: es ? "Laboratorio de acciones" : "Action Lab" }));
    const execute = screen.getByRole("button", { name: es ? "Aplicar acción" : "Apply action" });
    const actionSelect = screen.getByLabelText(es ? "Acción" : "Action");
    const executed = () => api.executeAdministrativeObjectAction.mock.calls.length > 0;
    const missingAction = es ? "Elige una acción para aplicar." : "Choose an action to apply.";
    expect(execute).toHaveAccessibleDescription(missingAction);
    expectRefusedEveryWay(execute, missingAction, executed);
    fireEvent.change(actionSelect, { target: { value: "include" } });
    const missingTarget = es ? "Elige un elemento para esta acción." : "Choose a target for this action.";
    expect(execute).toHaveAccessibleDescription(missingTarget);
    expectRefusedEveryWay(execute, missingTarget, executed);
    fireEvent.change(actionSelect, { target: { value: "case_record_review" } });
    const noTarget = es ? "No hay elementos disponibles para esta acción en este momento." : "Nothing is eligible for this action right now.";
    expect(execute).toHaveAccessibleDescription(noTarget);
    expectRefusedEveryWay(execute, noTarget, executed);
  });

  it("shows the placeholder when a refresh removes the selected packet issue", async () => {
    const [staffing, safety] = DESK.fieldNoteBlocks;
    const api = makeApi({
      loadAdministrativeEvidence: vi.fn()
        .mockResolvedValueOnce({ ...DESK, fieldNoteBlocks: [{ ...staffing, packetState: "included" }, safety] })
        .mockResolvedValue({ ...DESK, fieldNoteBlocks: [{ ...staffing, packetState: "excluded" }, safety] }),
    });
    renderPanel(api);
    const button = await screen.findByRole("button", { name: "Draft packet" });
    const form = within(button.form);
    const issue = form.getByLabelText("Topic");
    const title = form.getByLabelText("Packet title");
    fireEvent.change(issue, { target: { value: staffing.issueKey } });
    fireEvent.change(title, { target: { value: "Keep this draft" } });
    expect(button).not.toHaveAttribute("aria-disabled");

    const row = screen.getByText("staffing · Listening session").closest(".xus-row");
    fireEvent.click(within(row).getByRole("button", { name: "Exclude" }));
    await waitFor(() => expect(form.queryByRole("option", { name: staffing.issueKey })).not.toBeInTheDocument());
    expect(form.getAllByRole("option").map((option) => option.value)).toEqual(["", safety.issueKey]);
    expect(issue).toHaveValue("");
    expect(issue).toHaveDisplayValue("Topic");
    expect(title).toHaveValue("Keep this draft");
    expect(button).toHaveAccessibleDescription("Choose an issue for the packet.");
    fireEvent.submit(button.form);
    expect(api.draftFieldNotePacket).not.toHaveBeenCalled();

    fireEvent.change(issue, { target: { value: safety.issueKey } });
    fireEvent.click(button);
    await waitFor(() => expect(api.draftFieldNotePacket).toHaveBeenCalledExactlyOnceWith(safety.issueKey, "Keep this draft"));
  });
  it("preserves an unsent draft when language changes rebuild the same scope's adapter", async () => {
    const firstApi = makeApi();
    const nextApi = makeApi();
    const view = render(<LanguageProvider lang="en"><AdministrativeEvidencePanel api={firstApi} scopeKey="member-a:org-a:chapter-a" /></LanguageProvider>);
    await screen.findByText("staffing · Listening session");
    fireEvent.change(screen.getByLabelText("Source title"), { target: { value: "Unsent field notes" } });
    fireEvent.change(screen.getByLabelText("Evidence text"), { target: { value: "Private draft retained in its original scope" } });
    view.rerender(<LanguageProvider lang="es"><AdministrativeEvidencePanel api={nextApi} scopeKey="member-a:org-a:chapter-a" /></LanguageProvider>);
    await waitFor(() => expect(nextApi.loadAdministrativeEvidence).toHaveBeenCalledWith(0));
    expect(screen.getByLabelText("Título de la fuente")).toHaveValue("Unsent field notes");
    expect(screen.getByLabelText("Texto de evidencia")).toHaveValue("Private draft retained in its original scope");
    expect(firstApi.addFieldNoteEvidence).not.toHaveBeenCalled();
    expect(nextApi.addFieldNoteEvidence).not.toHaveBeenCalled();
  });

  it("keeps a pending write failure and its draft through a same-scope language change", async () => {
    let refuse;
    const firstApi = makeApi({ addFieldNoteEvidence: vi.fn(() => new Promise((resolve, reject) => { refuse = reject; })) });
    const nextApi = makeApi();
    const view = render(<LanguageProvider lang="en"><AdministrativeEvidencePanel api={firstApi} scopeKey="same-scope" /></LanguageProvider>);
    await screen.findByLabelText("Source title");
    fireEvent.change(screen.getByLabelText("Source title"), { target: { value: "Unsent title" } });
    fireEvent.change(screen.getByLabelText("Source provenance"), { target: { value: "Authorized draft" } });
    fireEvent.change(screen.getAllByLabelText("Topic")[0], { target: { value: "staffing" } });
    fireEvent.change(screen.getByLabelText("Evidence text"), { target: { value: "Unsent evidence" } });
    fireEvent.submit(screen.getByRole("button", { name: "Add Field Notes evidence" }).closest("form"));
    view.rerender(<LanguageProvider lang="es"><AdministrativeEvidencePanel api={nextApi} scopeKey="same-scope" /></LanguageProvider>);
    await waitFor(() => expect(nextApi.loadAdministrativeEvidence).toHaveBeenCalled());
    await act(async () => refuse(new Error("write refused")));
    expect(await screen.findByText(/operation failed|operación falló/)).toBeVisible();
    expect(screen.getByLabelText("Título de la fuente")).toHaveValue("Unsent title");
    expect(screen.getByLabelText("Texto de evidencia")).toHaveValue("Unsent evidence");
  });

  it("clears the private draft on an explicit scope change even when the adapter is reused", async () => {
    const api = makeApi();
    const view = render(<LanguageProvider lang="en"><AdministrativeEvidencePanel api={api} scopeKey="member-a:org-a:chapter-a" /></LanguageProvider>);
    await screen.findByText("staffing · Listening session");
    fireEvent.change(screen.getByLabelText("Source title"), { target: { value: "Old scope draft" } });
    view.rerender(<LanguageProvider lang="en"><AdministrativeEvidencePanel api={api} scopeKey="member-a:org-a:chapter-b" /></LanguageProvider>);
    expect(screen.queryByDisplayValue("Old scope draft")).not.toBeInTheDocument();
    expect(screen.queryByText("Overnight vacancies remain open.")).not.toBeInTheDocument();
    await screen.findByText("staffing · Listening session");
    expect(screen.getByLabelText("Source title")).toHaveValue("");
  });

  it("immediately removes the previous scope's evidence and draft before a replacement read", async () => {
    const allowed = makeApi();
    let refuse;
    const denied = makeApi({ loadAdministrativeEvidence: vi.fn(() => new Promise((resolve, reject) => { refuse = reject; })) });
    const view = renderPanel(allowed);
    await screen.findByText("staffing · Listening session");
    fireEvent.change(screen.getByLabelText("Source title"), { target: { value: "Private draft" } });
    view.rerender(<LanguageProvider lang="en"><AdministrativeEvidencePanel api={denied} /></LanguageProvider>);
    expect(screen.queryByText("Overnight vacancies remain open.")).not.toBeInTheDocument();
    expect(screen.queryByText("Assembled staffing evidence")).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue("Private draft")).not.toBeInTheDocument();
    await waitFor(() => expect(denied.loadAdministrativeEvidence).toHaveBeenCalledWith(0));
    await act(async () => refuse({ code: "42501", status: 403 }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Evidence operations are unavailable");
    expect(screen.queryByRole("button", { name: "Add Field Notes evidence" })).not.toBeInTheDocument();
    expect(screen.queryByText("Overnight vacancies remain open.")).not.toBeInTheDocument();
  });

  it.each([{ status: 401 }, { status: 403 }, { code: "42501" }])("clears cached evidence after a same-scope read refusal %j", async (refusal) => {
    const api = makeApi({ loadAdministrativeEvidence: vi.fn().mockResolvedValueOnce(DESK).mockRejectedValueOnce(refusal) });
    renderPanel(api);
    const row = (await screen.findByText("staffing · Listening session")).closest(".xus-row");
    fireEvent.click(within(row).getByRole("button", { name: "Include" }));
    await screen.findByRole("alert");
    expect(screen.queryByText("Overnight vacancies remain open.")).not.toBeInTheDocument();
    expect(screen.queryByText("Assembled staffing evidence")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Action Lab" }));
    expect(screen.queryByText("Sam Admin")).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "UG-001 · Schedule issue" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Apply action" })).not.toBeInTheDocument();
  });

  it("retires an old scope's pending mutation without reloading or replacing the new desk", async () => {
    let finish;
    const oldApi = makeApi({ executeAdministrativeObjectAction: vi.fn(() => new Promise(resolve => { finish = resolve; })) });
    const nextApi = makeApi({ loadAdministrativeEvidence: vi.fn().mockResolvedValue({ ...DESK, fieldNoteBlocks: [], packets: [] }) });
    const view = renderPanel(oldApi);
    const row = (await screen.findByText("staffing · Listening session")).closest(".xus-row");
    fireEvent.click(within(row).getByRole("button", { name: "Include" }));
    view.rerender(<LanguageProvider lang="en"><AdministrativeEvidencePanel api={nextApi} /></LanguageProvider>);
    await screen.findByText("No Field Notes evidence yet.");
    await act(async () => finish({ created: true }));
    expect(oldApi.loadAdministrativeEvidence).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Overnight vacancies remain open.")).not.toBeInTheDocument();
    expect(screen.queryByText("Saved.")).not.toBeInTheDocument();
  });

  it.each(["saved", "failed"])("ignores a retired %s mutation's pending refresh", async (outcome) => {
    let finishRefresh;
    const oldApi = makeApi({
      loadAdministrativeEvidence: vi.fn().mockResolvedValueOnce(DESK).mockImplementationOnce(() => new Promise(resolve => { finishRefresh = resolve; })),
      executeAdministrativeObjectAction: outcome === "saved" ? vi.fn().mockResolvedValue({ created: true }) : vi.fn().mockRejectedValue(new Error("write refused")),
    });
    const nextApi = makeApi({ loadAdministrativeEvidence: vi.fn().mockResolvedValue({ ...DESK, fieldNoteBlocks: [], packets: [] }) });
    const view = renderPanel(oldApi);
    const row = (await screen.findByText("staffing · Listening session")).closest(".xus-row");
    fireEvent.click(within(row).getByRole("button", { name: "Include" }));
    await waitFor(() => expect(oldApi.loadAdministrativeEvidence).toHaveBeenCalledTimes(2));
    view.rerender(<LanguageProvider lang="en"><AdministrativeEvidencePanel api={nextApi} /></LanguageProvider>);
    await screen.findByText("No Field Notes evidence yet.");
    await act(async () => finishRefresh(DESK));
    expect(screen.queryByText("Overnight vacancies remain open.")).not.toBeInTheDocument();
    expect(screen.queryByText("Saved.")).not.toBeInTheDocument();
    expect(screen.queryByText("The operation failed. Nothing was reported as saved.")).not.toBeInTheDocument();
    expect(nextApi.loadAdministrativeEvidence).toHaveBeenCalledTimes(1);
  });

  it("ignores a rejected mutation from a retired scope", async () => {
    let rejectMutation;
    const oldApi = makeApi({ executeAdministrativeObjectAction: vi.fn(() => new Promise((resolve, reject) => { rejectMutation = reject; })) });
    const nextApi = makeApi({ loadAdministrativeEvidence: vi.fn().mockResolvedValue({ ...DESK, fieldNoteBlocks: [], packets: [] }) });
    const view = renderPanel(oldApi);
    const row = (await screen.findByText("staffing · Listening session")).closest(".xus-row");
    fireEvent.click(within(row).getByRole("button", { name: "Include" }));
    view.rerender(<LanguageProvider lang="en"><AdministrativeEvidencePanel api={nextApi} /></LanguageProvider>);
    await screen.findByText("No Field Notes evidence yet.");
    await act(async () => rejectMutation(new Error("late refusal")));
    expect(oldApi.loadAdministrativeEvidence).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(nextApi.loadAdministrativeEvidence).toHaveBeenCalledTimes(1);
  });

  it("ignores a rejected read from a retired scope", async () => {
    let rejectRead;
    const oldApi = makeApi({ loadAdministrativeEvidence: vi.fn(() => new Promise((resolve, reject) => { rejectRead = reject; })) });
    const nextApi = makeApi();
    const view = renderPanel(oldApi);
    await waitFor(() => expect(oldApi.loadAdministrativeEvidence).toHaveBeenCalledTimes(1));
    view.rerender(<LanguageProvider lang="en"><AdministrativeEvidencePanel api={nextApi} /></LanguageProvider>);
    await screen.findByText("staffing · Listening session");
    await act(async () => rejectRead({ status: 403 }));
    expect(screen.getByText("Overnight vacancies remain open.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("operates Field Notes and Action Lab through the bounded API", async () => {
    const api = makeApi();
    renderPanel(api);
    const panel = await screen.findByRole("article");
    expect(await within(panel).findByText(/Recorded with consent/)).toBeInTheDocument();
    expect(within(panel).getByText(/Confirm the date/)).toBeInTheDocument();
    expect(within(panel).getByText("Assembled staffing evidence")).toBeInTheDocument();
    expect(api.loadAdministrativeEvidence).toHaveBeenCalledWith(0);

    const noteForm = within(panel).getByRole("button", { name: "Add Field Notes evidence" }).closest("form");
    fireEvent.change(within(noteForm).getByLabelText("Source title"), { target: { value: "Night-shift interview" } });
    fireEvent.change(within(noteForm).getByLabelText("Source type"), { target: { value: "observation" } });
    fireEvent.change(within(noteForm).getByLabelText("Source provenance"), { target: { value: "Authorized steward notes" } });
    fireEvent.change(within(noteForm).getByLabelText("Topic"), { target: { value: "staffing" } });
    fireEvent.change(within(noteForm).getByLabelText("Evidence text"), { target: { value: "Two vacancies observed." } });
    fireEvent.change(within(noteForm).getByLabelText("Explanation (optional)"), { target: { value: "Needs confirmation" } });
    fireEvent.submit(noteForm);
    await waitFor(() => expect(api.addFieldNoteEvidence).toHaveBeenCalledWith({ sourceTitle: "Night-shift interview", sourceType: "observation", provenance: "Authorized steward notes", issueKey: "staffing", body: "Two vacancies observed.", annotation: "Needs confirmation" }));

    const staffingRow = within(panel).getByText("staffing · Listening session").closest(".xus-row");
    fireEvent.click(within(staffingRow).getByRole("button", { name: "Include" }));
    await waitFor(() => expect(api.executeAdministrativeObjectAction).toHaveBeenCalledWith({ targetKind: "field_note_block", targetId: "block-1", actionKey: "include" }));
    fireEvent.click(within(staffingRow).getByRole("button", { name: "Exclude" }));
    await waitFor(() => expect(api.executeAdministrativeObjectAction).toHaveBeenCalledWith({ targetKind: "field_note_block", targetId: "block-1", actionKey: "exclude" }));

    const packetForm = within(panel).getByRole("button", { name: "Draft packet" }).closest("form");
    expect(within(packetForm).queryByRole("option", { name: "staffing" })).not.toBeInTheDocument();
    fireEvent.change(within(packetForm).getByLabelText("Topic"), { target: { value: "Safety Review" } });
    fireEvent.change(within(packetForm).getByLabelText("Packet title"), { target: { value: "Staffing follow-up" } });
    fireEvent.submit(packetForm);
    await waitFor(() => expect(api.draftFieldNotePacket).toHaveBeenCalledWith("Safety Review", "Staffing follow-up"));
    fireEvent.click(within(panel).getAllByRole("button", { name: "Mark review ready" })[0]);
    await waitFor(() => expect(api.executeAdministrativeObjectAction).toHaveBeenCalledWith({ targetKind: "field_note_packet", targetId: "packet-1", actionKey: "mark_review_ready" }));

    fireEvent.click(within(panel).getByRole("button", { name: "Action Lab" }));
    const actionForm = within(panel).getByRole("button", { name: "Apply action" }).closest("form");
    const actionSelect = within(actionForm).getByLabelText("Action");
    const targetSelect = within(actionForm).getByLabelText("Applies to");
    fireEvent.change(actionSelect, { target: { value: "include" } });
    await waitFor(() => expect(targetSelect).toHaveValue(""));
    expect(within(actionForm).getByRole("button", { name: "Apply action" })).toHaveAttribute("aria-disabled", "true");
    fireEvent.change(targetSelect, { target: { value: "block-1" } });
    fireEvent.change(actionSelect, { target: { value: "mark_review_ready" } });
    await waitFor(() => expect(targetSelect).toHaveValue(""));
    fireEvent.change(targetSelect, { target: { value: "packet-1" } });
    fireEvent.change(within(actionForm).getByLabelText("Note (optional)"), { target: { value: "Packet checked" } });
    fireEvent.submit(actionForm);
    await waitFor(() => expect(api.executeAdministrativeObjectAction).toHaveBeenCalledWith({ actionKey: "mark_review_ready", targetKind: "field_note_packet", targetId: "packet-1", note: "Packet checked" }));
    expect(within(actionForm).queryByRole("option", { name: "Safety packet" })).not.toBeInTheDocument();
    fireEvent.change(actionSelect, { target: { value: "case_record_review" } });
    await waitFor(() => expect(targetSelect).toHaveValue(""));
    fireEvent.change(targetSelect, { target: { value: "case-1" } });
    // #12881 (U01-120): the entry names what changed, not two field dumps.
    expect(within(panel).getByText("Status: Draft → Review ready")).toBeInTheDocument();
    expect(within(panel).getByText("Marked ready for review: Evidence packet · Safety packet", { selector: "strong" })).toBeInTheDocument();
    expect(within(panel).getByText(historySubject("Evidence packet · Safety packet"))).toBeInTheDocument();
    expect(within(panel).getByText("“Reviewed”")).toBeInTheDocument();
    expect(within(panel).getByText(`Done by Sam Admin · ${stampText("en", "2026-08-30T12:30:00Z")}`)).toBeInTheDocument();

    fireEvent.click(within(panel).getByRole("button", { name: "Next" }));
    await waitFor(() => expect(api.loadAdministrativeEvidence).toHaveBeenCalledWith(1));
    fireEvent.click(within(panel).getByRole("button", { name: "Previous" }));
    await waitFor(() => expect(api.loadAdministrativeEvidence).toHaveBeenLastCalledWith(0));
    expect(within(panel).getByText("Saved.")).toBeInTheDocument();
  });

  // REQ-UG-POMS-FUNCTION-REMOVAL-20261003: the owner removed the POMS
  // function, so the workspace opens on Field Notes and offers two tabs only.
  it("offers only Field Notes and Action Lab, opening on Field Notes", async () => {
    renderPanel(makeApi());
    const panel = await screen.findByRole("article");
    await within(panel).findByText(/Recorded with consent/);
    const tabs = within(within(panel).getByRole("group", { name: "Evidence operations" })).getAllByRole("button");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Field Notes", "Action Lab"]);
    expect(tabs[0]).toHaveAttribute("aria-pressed", "true");
    expect(panel.textContent).not.toMatch(/poms|ingest/i);
    expect(within(panel).queryByRole("searchbox")).not.toBeInTheDocument();
  });

  it("distinguishes load and write failures from empty Spanish states", async () => {
    const api = makeApi({
      loadAdministrativeEvidence: vi.fn()
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValue({ fieldNoteBlocks: [], packets: [], actions: [], history: [], hasNext: {} }),
      addFieldNoteEvidence: vi.fn().mockRejectedValue(new Error("write failed")),
    });
    renderPanel(api, "es");
    expect(await screen.findByRole("alert")).toHaveTextContent("Las operaciones de evidencia no están disponibles");
    fireEvent.click(screen.getByRole("button", { name: "Intentar de nuevo" }));
    expect(await screen.findByText("Aún no hay evidencia de Notas de campo.")).toBeInTheDocument();
    expect(screen.getByText("Aún no hay paquetes de evidencia.")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Entrevista" })).toHaveValue("interview");
    expect(screen.getByRole("option", { name: "Observación" })).toHaveValue("observation");
    const noteForm = screen.getByRole("button", { name: "Agregar evidencia de Notas de campo" }).closest("form");
    fireEvent.change(within(noteForm).getByLabelText("Título de la fuente"), { target: { value: "Entrevista nocturna" } });
    fireEvent.change(within(noteForm).getByLabelText("Procedencia de la fuente"), { target: { value: "Notas autorizadas" } });
    fireEvent.change(within(noteForm).getByLabelText("Tema"), { target: { value: "personal" } });
    fireEvent.change(within(noteForm).getByLabelText("Texto de evidencia"), { target: { value: "Dos vacantes." } });
    fireEvent.submit(noteForm);
    expect(await screen.findByRole("alert")).toHaveTextContent("La operación falló");
    fireEvent.click(screen.getByRole("button", { name: "Laboratorio de acciones" }));
    expect(screen.getByText("Aún no se han registrado acciones.")).toBeInTheDocument();
  });

  it("reports a committed write honestly when only the refresh fails", async () => {
    const api = makeApi({
      loadAdministrativeEvidence: vi.fn().mockResolvedValueOnce(DESK).mockRejectedValueOnce(new Error("refresh failed")),
    });
    renderPanel(api);
    const row = (await screen.findByText("staffing · Listening session")).closest(".xus-row");
    fireEvent.click(within(row).getByRole("button", { name: "Include" }));
    await waitFor(() => expect(screen.getByText(SPOKEN)).toHaveTextContent("Saved, but the refreshed view is unavailable"));
    expect(api.executeAdministrativeObjectAction).toHaveBeenCalledTimes(1);
  });

  it("localizes workflow state values in rows and audit history", async () => {
    renderPanel(makeApi(), "es");
    expect(await screen.findByText("Entrevista", { selector: ".xus-meta" })).toBeInTheDocument();
    // #12826 (U01-90, U01-96): included is green, a draft amber, review-ready green.
    expect(screen.getAllByText("Borrador", { selector: ".sg-chip" })[0]).toHaveClass("sg-chip--due");
    expect(screen.getByText("Listo para revisión", { selector: ".sg-chip" })).toHaveClass("sg-chip--ok");
    fireEvent.click(screen.getByRole("button", { name: "Laboratorio de acciones" }));
    expect(await screen.findByText("Estado: Borrador → Listo para revisión")).toBeInTheDocument();
    expect(screen.getByText(historySubject("Paquete de evidencia · Safety packet"))).toBeInTheDocument();
  });

  // UX-UG-EVIDENCE-ACTION-LAB-SPEAKS-ENGINEER-20261125 (#9975, A-21
  // of #9529): the header, form and history read "reusable object actions",
  // "Target object", "Execute action", "Execution history", "Actor" and
  // "Executed". Fictional desk only.
  it.each([
    ["en", { tab: "Action Lab", sub: /apply actions to evidence, packets, issues, tasks and workers\. Actions applied here are logged\./, action: "Action", target: "Applies to", note: "Note (optional)",
      button: "Apply action", history: "Action history", doneBy: /^Done by Sam Admin · /, recorded: /^Status: Draft → Review ready$/,
      banned: /Target object|Execut|Reusable action|object actions|\bActor\b/ }],
    ["es", { tab: "Laboratorio de acciones", sub: /aplica acciones a evidencia, paquetes, asuntos, tareas y trabajadores\. Las acciones aplicadas aquí quedan registradas\./, action: "Acción", target: "Se aplica a", note: "Nota (opcional)",
      button: "Aplicar acción", history: "Historial de acciones", doneBy: /^Hecho por Sam Admin · /, recorded: /^Estado: Borrador → Listo para revisión$/,
      banned: /Objeto de destino|[Ee]jecu|Acción reutilizable|acciones reutilizables|Responsable/ }],
  ])("names the Action Lab form and history in plain words (%s)", async (lang, expected) => {
    const { container } = renderPanel(makeApi(), lang);
    expect(await screen.findByText(expected.sub)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: expected.tab }));
    expect(await screen.findByLabelText(expected.action)).toBeInTheDocument();
    expect(screen.getByLabelText(expected.target)).toBeInTheDocument();
    expect(screen.getByLabelText(expected.note)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: expected.button })).toBeInTheDocument();
    expect(screen.getByText(expected.history)).toBeInTheDocument();
    expect(screen.getAllByText(expected.doneBy).length).toBeGreaterThan(0);
    expect(screen.getAllByText(expected.recorded).length).toBeGreaterThan(0);
    expect(container.textContent).not.toMatch(expected.banned);
  });

  it.each([
    ["en", "Action Lab", "Worker profile", "Worker name unavailable", "Field Notes evidence"],
    ["es", "Laboratorio de acciones", "Perfil de trabajador/a", "Nombre del trabajador no disponible", "Evidencia de Notas de campo"],
  ])("uses authorized names and readable topics in action history (%s)", async (lang, tab, kind, unavailable, notesKind) => {
    const targetId = "1397c8ca-9f2d-4afb-8dbc-ff2cab36a66e";
    const missingId = "153e2c66-9f2d-4afb-8dbc-ff2cab36a66e";
    const base = { ...DESK.history[0], actionKey: "member_record_review", targetKind: "member_profile" };
    const desk = {
      ...DESK,
      actionTargets: [
        { targetKind: "member_profile", id: targetId, label: "Avery Brooks" },
        { targetKind: "chapter_task", id: missingId, label: "Unrelated title" },
      ],
      history: [
        { ...base, targetId, targetLabel: "Member 1397c8ca" },
        { ...base, id: "missing-run", targetId: missingId, targetLabel: "Member 153e2c66" },
        { ...base, id: "named-run", targetId, targetLabel: "Avery at time of review" },
        { ...DESK.history[1], targetLabel: "riverbend-ventilation-2026 · Listening session" },
      ],
    };
    const api = makeApi({ loadAdministrativeEvidence: vi.fn().mockResolvedValue(desk) });
    const { container } = renderPanel(api, lang);
    fireEvent.click(await screen.findByRole("button", { name: tab }));
    expect(await screen.findByText(historySubject(`${kind} · Avery Brooks`))).toBeVisible();
    expect(screen.getByText(historySubject(`${kind} · ${unavailable}`))).toBeVisible();
    expect(screen.getByText(historySubject(`${kind} · Avery at time of review`))).toBeVisible();
    expect(screen.getByText(historySubject(`${notesKind} · Riverbend ventilation 2026 · Listening session`))).toBeVisible();
    expect(container.textContent).not.toMatch(/1397c8ca|153e2c66|Unrelated title|riverbend-ventilation-2026/);
  });

  // BUG-UNIONGROUND-AUDIT-WEB-FACTS-THAT-CONTRADICT-20261207 (#12777, U01-121): the
  // desk names only its first 25 listed targets, so most history rows said "Member
  // name unavailable". The server's targetName names any authorized target.
  it.each([
    ["en", "Action Lab", "Worker profile", "Campaign task", "Worker name unavailable"],
    ["es", "Laboratorio de acciones", "Perfil de trabajador/a", "Tarea de la campaña", "Nombre del trabajador no disponible"],
  ])("names history targets beyond the listed ones from the server's current name (%s)", async (lang, tab, kind, taskKind, unavailable) => {
    const unlisted = "2a7c1d9e-9f2d-4afb-8dbc-ff2cab36a66e";
    const departed = "3b8d2e0f-9f2d-4afb-8dbc-ff2cab36a66e";
    const base = { ...DESK.history[0], actionKey: "member_record_review", targetKind: "member_profile" };
    const desk = {
      ...DESK,
      actionTargets: [{ targetKind: "member_profile", id: "someone-else", label: "Aaron Abbott" }],
      history: [
        { ...base, targetId: unlisted, targetLabel: "Member 2a7c1d9e", targetName: "Zoe Whitfield" },
        { ...base, id: "departed-run", targetId: departed, targetLabel: "Member 3b8d2e0f", targetName: null },
        { ...base, id: "task-run", actionKey: "task_record_review", targetKind: "chapter_task", targetId: "task-99",
          targetLabel: "c-1a2b3c4d5e task #99", targetName: "Replace the break-room fan" },
      ],
    };
    const { container } = renderPanel(makeApi({ loadAdministrativeEvidence: vi.fn().mockResolvedValue(desk) }), lang);
    fireEvent.click(await screen.findByRole("button", { name: tab }));
    expect(await screen.findByText(historySubject(`${kind} · Zoe Whitfield`))).toBeVisible();
    expect(screen.getByText(historySubject(`${kind} · ${unavailable}`))).toBeVisible();
    expect(screen.getByText(historySubject(`${taskKind} · Replace the break-room fan`))).toBeVisible();
    expect(container.textContent).not.toMatch(/2a7c1d9e|3b8d2e0f|task #99|c-1a2b3c4d5e/);
  });

  it.each([
    ["en", "Action Lab", "Campaign task", "Task #23 (title unavailable)"],
    ["es", "Laboratorio de acciones", "Tarea de la campaña", "Tarea n.º 23 (título no disponible)"],
  ])("uses authorized task titles in action history (%s)", async (lang, tab, kind, fallback) => {
    const chapter = "2b76d3d5-b31b-4c97-b058-7d260f1c43d3";
    const reviewedTask = { ...DESK.history[0], actionKey: "task_record_review", targetKind: "chapter_task" };
    const desk = {
      ...DESK,
      actionTargets: [
        { targetKind: "chapter_task", id: "task-22", label: "Check the ventilation" },
        { targetKind: "member_case", id: "task-23", label: "Unrelated issue" },
      ],
      history: [
        { ...reviewedTask, targetId: "task-22", targetLabel: `${chapter} task #22` },
        { ...reviewedTask, id: "missing-task-review", targetId: "task-23", targetLabel: `${chapter} task #23` },
        { ...reviewedTask, id: "named-task-review", targetId: "task-22", targetLabel: "Ventilation before repairs" },
      ],
    };
    const api = makeApi({ loadAdministrativeEvidence: vi.fn().mockResolvedValue(desk) });
    const { container } = renderPanel(api, lang);
    fireEvent.click(await screen.findByRole("button", { name: tab }));
    expect(await screen.findByText(historySubject(`${kind} · Check the ventilation`))).toBeVisible();
    expect(screen.getByText(historySubject(`${kind} · ${fallback}`))).toBeVisible();
    expect(screen.getByText(historySubject(`${kind} · Ventilation before repairs`))).toBeVisible();
    expect(container.textContent).not.toContain(chapter);
    expect(container.textContent).not.toContain("Unrelated issue");
  });

  it.each([
    ["en", "Action Lab", "Bargaining unit task"],
    ["es", "Laboratorio de acciones", "Tarea de la campaña"],
  ])("uses the chapter vocabulary for task reviews in %s", async (lang, tab, kind) => {
    const history = [{
      ...DESK.history[0],
      actionKey: "task_record_review",
      targetKind: "chapter_task",
      targetId: "task-1",
      targetLabel: "North Campaign walk-through",
    }];
    const api = makeApi({ loadAdministrativeEvidence: vi.fn().mockResolvedValue({ ...DESK, history }) });
    render(<LanguageProvider lang={lang} labelOverrides={{ "term.chapter": "Bargaining unit" }}>
      <AdministrativeEvidencePanel api={api} />
    </LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: tab }));
    expect(await screen.findByText(historySubject(`${kind} · North Campaign walk-through`))).toBeVisible();
  });

  // UX-UG-EVIDENCE-HISTORY-RAW-STAMPS-AND-JSON-STATES-20260920
  // Ledger 1256: a note, name or label holding a replacement pattern prints as written.
  it("prints notes, names and labels holding $& or $1 exactly as written", async () => {
    const history = [{ id: "run-dollar", actionKey: "mark_review_ready", targetKind: "field_note_packet", targetId: "packet-2", targetLabel: "Packet $& and $1",
      note: "Paid $& for $1 parking, $` too", previousState: { status: "draft" }, resultingState: { status: "review_ready" }, actorLabel: "Sam $& Admin", createdAt: null }];
    renderPanel(makeApi({ loadAdministrativeEvidence: vi.fn().mockResolvedValue({ ...DESK, history }) }));
    fireEvent.click(await screen.findByRole("button", { name: "Action Lab" }));
    expect(await screen.findByText("Marked ready for review: Evidence packet · Packet $& and $1", { selector: "strong" })).toBeInTheDocument();
    expect(screen.getByText("“Paid $& for $1 parking, $` too”")).toBeInTheDocument();
    expect(screen.getByText("Done by Sam $& Admin")).toBeInTheDocument();
  });

  it("renders audit stamps, states, and target kinds as localized words, not machine text", async () => {
    const history = [
      { id: "run-case", actionKey: "case_record_review", targetKind: "member_case", targetId: "case-1", targetLabel: "UG-001", note: "", previousState: { status: "draft" }, resultingState: { status: "draft", reviewRecorded: true }, actorLabel: "Sam Admin", createdAt: "2026-08-30T12:30:00Z" },
      { id: "run-block", actionKey: "exclude", targetKind: "field_note_block", targetId: "block-1", targetLabel: "staffing · Listening session", note: "", previousState: { packetState: "included" }, resultingState: { packetState: "excluded", blocked: false }, actorLabel: "Sam Admin", createdAt: "2026-08-30T13:00:00Z" },
      { id: "run-unknown", actionKey: "future_action", targetKind: "future_kind", targetId: "x-1", targetLabel: "Later object", note: "", previousState: {}, resultingState: { status: "future_state", detail: { reviewRecorded: null } }, actorLabel: "Sam Admin", createdAt: "2026-08-30T14:00:00Z" },
    ];
    renderPanel(makeApi({ loadAdministrativeEvidence: vi.fn().mockResolvedValue({ ...DESK, history }) }), "es");
    fireEvent.click(await screen.findByRole("button", { name: "Laboratorio de acciones" }));
    expect(await screen.findByText(historySubject("Asunto de trabajador/a · UG-001"))).toBeInTheDocument();
    // #12881: only what changed; a field set for the first time shows its new value.
    expect(screen.getByText("Revisión registrada: Sí")).toBeInTheDocument();
    expect(screen.getByText("Estado del paquete: Incluido → Excluido · Bloqueado: No")).toBeInTheDocument();
    expect(screen.getByText("Estado: No disponible · No disponible")).toBeInTheDocument();
    expect(screen.getByText(historySubject("No disponible · Later object"))).toBeInTheDocument();
    expect(screen.getByText("No disponible: No disponible · Later object", { selector: "strong" })).toBeInTheDocument();
    expect(screen.getByText(`Hecho por Sam Admin · ${stampText("es", "2026-08-30T12:30:00Z")}`)).toBeInTheDocument();
    for (const row of document.querySelectorAll(".xus-row")) {
      expect(row.textContent).not.toMatch(/[{}"]/);
      expect(row.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
      expect(row.textContent).not.toMatch(/\b(member_case|field_note_block|future_kind|future_state|future_action|detail)\b/);
    }
  });

  it("disables direct no-ops and removes ineligible Action Lab targets", async () => {
    const included = { ...DESK, fieldNoteBlocks: [{ ...DESK.fieldNoteBlocks[0], packetState: "included" }] };
    renderPanel(makeApi({ loadAdministrativeEvidence: vi.fn().mockResolvedValue(included) }));
    const noteRow = (await screen.findByText("staffing · Listening session")).closest(".xus-row");
    expect(within(noteRow).getByRole("button", { name: "Include" })).toHaveAttribute("aria-disabled", "true");
    expect(within(noteRow).getByRole("button", { name: "Exclude" })).toBeEnabled();
    const reviewReady = screen.getByText("Safety packet").closest(".xus-row");
    expect(within(reviewReady).getByRole("button", { name: "Mark review ready" })).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(screen.getByRole("button", { name: "Action Lab" }));
    const actionSelect = await screen.findByLabelText("Action");
    fireEvent.change(actionSelect, { target: { value: "include" } });
    expect(screen.queryByRole("option", { name: "staffing · Listening session" })).not.toBeInTheDocument();
    fireEvent.change(actionSelect, { target: { value: "exclude" } });
    expect(screen.getByRole("option", { name: "staffing · Listening session" })).toBeInTheDocument();
  });

  it("keeps focus and the workspace through a page change and a mutation", async () => {
    // Waits for a browser to move focus to body off a disabled control, then
    // proves the panel restores it, so the focus fixup stays on here.
    enableFocusFixup();
    const pageTwo = { ...DESK, fieldNoteBlocks: [{ ...DESK.fieldNoteBlocks[0], id: "block-3", sourceTitle: "Page two source" }], hasNext: { notes: false } };
    // Hold each response until its pending state has been checked. A fixed
    // 100 ms response can finish before a loaded worker observes aria-busy.
    const initialLoad = Promise.withResolvers();
    const nextPageLoad = Promise.withResolvers();
    const previousPageLoad = Promise.withResolvers();
    const mutation = Promise.withResolvers();
    const mutationRefresh = Promise.withResolvers();
    const api = makeApi({
      loadAdministrativeEvidence: vi.fn()
        .mockReturnValueOnce(initialLoad.promise)
        .mockReturnValueOnce(nextPageLoad.promise)
        .mockReturnValueOnce(previousPageLoad.promise)
        .mockReturnValueOnce(mutationRefresh.promise),
      executeAdministrativeObjectAction: vi.fn().mockReturnValue(mutation.promise),
    });
    renderPanel(api);
    // First mount with no desk yet: the loading sentence renders.
    expect(screen.getByText("Loading evidence operations…")).toBeInTheDocument();
    await waitFor(() => expect(api.loadAdministrativeEvidence).toHaveBeenCalledWith(0));
    await act(async () => initialLoad.resolve(DESK));
    const panel = await screen.findByRole("article");
    expect(await within(panel).findByText(/Recorded with consent/)).toBeInTheDocument();
    expect(screen.queryByText("Loading evidence operations…")).not.toBeInTheDocument();
    const workspace = document.querySelector(".xus-admin-evidence__workspace");

    fireEvent.click(within(panel).getByRole("button", { name: "Next" }));
    await waitFor(() => expect(api.loadAdministrativeEvidence).toHaveBeenLastCalledWith(1), { timeout: 3000 });
    await waitFor(() => expect(workspace).toHaveAttribute("aria-busy", "true"));
    // The workspace stays mounted and readable; the loading sentence never replaces it.
    expect(workspace).toBeInTheDocument();
    expect(within(workspace).getByText("staffing · Listening session")).toBeInTheDocument();
    expect(screen.queryByText("Loading evidence operations…")).not.toBeInTheDocument();
    await act(async () => nextPageLoad.resolve(pageTwo));
    await waitFor(() => expect(workspace).toHaveAttribute("aria-busy", "false"), { timeout: 3000 });
    expect(within(panel).getAllByText("staffing · Page two source").length).toBeGreaterThan(0);

    fireEvent.click(within(panel).getByRole("button", { name: "Previous" }));
    await waitFor(() => expect(api.loadAdministrativeEvidence).toHaveBeenLastCalledWith(0), { timeout: 3000 });
    expect(workspace).toHaveAttribute("aria-busy", "true");
    expect(within(workspace).getByText("staffing · Page two source")).toBeInTheDocument();
    await act(async () => previousPageLoad.resolve(DESK));
    await waitFor(() => expect(within(panel).getAllByText("staffing · Listening session").length).toBeGreaterThan(0), { timeout: 3000 });
    await waitFor(() => expect(workspace).toHaveAttribute("aria-busy", "false"), { timeout: 3000 });
    const includeButton = within(within(panel).getByText("staffing · Listening session").closest(".xus-row")).getByRole("button", { name: "Include" });
    includeButton.focus();
    fireEvent.click(includeButton);
    await waitFor(() => expect(api.executeAdministrativeObjectAction).toHaveBeenCalledWith({ targetKind: "field_note_block", targetId: "block-1", actionKey: "include" }));
    // The workspace is a pending region, not inert, and the
    // pressed button stays enabled, pending and focused through jsdom's timed
    // focus fixup, so focus never drops to the page.
    expect(workspace).not.toHaveAttribute("inert");
    expect(workspace).toHaveAttribute("aria-disabled", "true");
    expect(includeButton).toBeEnabled();
    expect(includeButton).toHaveAttribute("aria-disabled", "true");
    await act(async () => { await afterRenderingUpdate(); });
    expect(includeButton).toHaveFocus();
    fireEvent.click(includeButton);
    expect(api.executeAdministrativeObjectAction).toHaveBeenCalledTimes(1);
    await act(async () => mutation.resolve({ created: true }));
    expect(api.loadAdministrativeEvidence).toHaveBeenCalledTimes(4);
    expect(workspace).toHaveAttribute("aria-busy", "true");
    expect(workspace).toHaveAttribute("aria-disabled", "true");
    expect(includeButton).toHaveFocus();
    await act(async () => mutationRefresh.resolve(DESK));
    await waitFor(() => expect(workspace).toHaveAttribute("aria-busy", "false"), { timeout: 3000 });
    expect(workspace).not.toHaveAttribute("aria-disabled");
    expect(document.querySelector(".xus-admin-evidence__workspace")).toBe(workspace);
    expect(includeButton).toHaveFocus();
  });

  it("ignores superseded load responses", async () => {
    let resolveSlow;
    const slowResponse = new Promise((resolve) => { resolveSlow = resolve; });
    const slowApi = makeApi({
      loadAdministrativeEvidence: vi.fn().mockImplementation(() => slowResponse),
    });
    const fastApi = makeApi({
      loadAdministrativeEvidence: vi.fn().mockResolvedValue({ ...DESK, packets: [{ ...DESK.packets[0], title: "Fast packet" }] }),
    });
    const { rerender } = renderPanel(slowApi);
    await waitFor(() => expect(slowApi.loadAdministrativeEvidence).toHaveBeenCalledWith(0));
    rerender(<LanguageProvider lang="en"><AdministrativeEvidencePanel api={fastApi} /></LanguageProvider>);
    expect((await screen.findAllByText("Fast packet")).length).toBeGreaterThan(0);
    resolveSlow({ ...DESK, packets: [{ ...DESK.packets[0], title: "Slow packet" }] });
    await waitFor(() => {
      expect(screen.getAllByText("Fast packet").length).toBeGreaterThan(0);
      expect(screen.queryByText("Slow packet")).not.toBeInTheDocument();
    });
  });
});

// Every evidence write shares one lock and keeps its control
// focused and pending while it runs.
describe("administrative evidence panel while a write runs", () => {
  const rowButton = (title, name) => within(screen.getByText(title).closest(".xus-row")).getByRole("button", { name });

  it("sends one write when two rows' Include and Exclude are pressed in the same tick", async () => {
    const api = makeApi();
    renderPanel(api);
    await screen.findByText("staffing · Listening session");
    const include = rowButton("staffing · Listening session", "Include");
    const exclude = rowButton("Safety Review · Inspection log", "Exclude");
    await expectOneWriteFromOneTick(api.executeAdministrativeObjectAction, [() => fireEvent.click(include), () => fireEvent.click(exclude)]);
    await waitFor(() => expect(exclude).not.toHaveAttribute("aria-disabled"));
    fireEvent.click(exclude);
    await waitFor(() => expect(api.executeAdministrativeObjectAction).toHaveBeenCalledTimes(2));
  });

  it("keeps Mark review ready focused and pending while the packet write runs", async () => {
    const api = makeApi();
    renderPanel(api);
    await screen.findByText("Staffing packet");
    const ready = within(screen.getByText("Staffing packet").closest(".xus-row")).getByRole("button", { name: "Mark review ready" });
    await expectHeldWriteFocus(api.executeAdministrativeObjectAction, ready);
    expect(api.executeAdministrativeObjectAction).toHaveBeenCalledOnce();
  });

  it("keeps Add Field Notes evidence focused while the evidence is saved, with Next pending", async () => {
    const api = makeApi();
    renderPanel(api);
    await screen.findByText("staffing · Listening session");
    const add = screen.getByRole("button", { name: "Add Field Notes evidence" });
    const noteForm = add.closest("form");
    for (const [label, value] of [["Source title", "Interview notes"], ["Source provenance", "Signed consent"], ["Topic", "staffing"], ["Evidence text", "Night shift is short."]]) {
      fireEvent.change(within(noteForm).getByLabelText(label), { target: { value } });
    }
    await expectHeldWriteFocus(api.addFieldNoteEvidence, add, () => {
      fireEvent.click(add);
      const next = screen.getByRole("button", { name: "Next" });
      expect(next).toBeEnabled();
      expect(next).toHaveAttribute("aria-disabled", "true");
    });
    expect(api.addFieldNoteEvidence).toHaveBeenCalledOnce();
  });
});
