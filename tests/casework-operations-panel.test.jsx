import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CaseworkOperationsPanel } from "../src/components/CaseworkOperationsPanel.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

const scope = {
  id: "case-1",
  organization_id: "org-1",
  chapter_id: "ch-1",
  step: "Intake",
  status: "active",
  is_restricted: false,
};

const caseData = {
  scope,
  strength: [],
  deadlines: [],
  checklists: [],
  transitions: [],
  alerts: [],
  management: [],
  retaliation: [],
  links: [],
  reminders: [],
};

function operationApi(overrides = {}) {
  return {
    loadCaseworkCase: vi.fn().mockResolvedValue(caseData),
    scoreCase: vi.fn().mockResolvedValue({}),
    setCaseRestriction: vi.fn().mockResolvedValue({}),
    createCaseDeadline: vi.fn().mockResolvedValue({}),
    requestDeadlineExtension: vi.fn().mockResolvedValue({}),
    decideDeadlineExtension: vi.fn().mockResolvedValue({}),
    advanceCaseStep: vi.fn().mockResolvedValue({}),
    createCaseAlert: vi.fn().mockResolvedValue({}),
    acknowledgeCaseAlert: vi.fn().mockResolvedValue({}),
    createCaseReminder: vi.fn().mockResolvedValue({}),
    setReminderStatus: vi.fn().mockResolvedValue({}),
    setChecklistItem: vi.fn().mockResolvedValue({}),
    logManagementBehavior: vi.fn().mockResolvedValue({}),
    addManagementAddendum: vi.fn().mockResolvedValue({}),
    linkCases: vi.fn().mockResolvedValue({}),
    ...overrides,
  };
}

function article(name) {
  return screen.getByRole("heading", { name }).closest("article");
}

function setField(container, label, value) {
  fireEvent.change(within(container).getByLabelText(label), { target: { value } });
}

// The case tools mount one tab at a time and keep each write form closed
// until its button is pressed.
const TABS = {
  en: { overview: "Overview", steps: "Steps", evidence: "Evidence", signals: "Signals", access: "Access" },
  es: { overview: "Resumen", steps: "Pasos", evidence: "Evidencia", signals: "Señales", access: "Acceso" },
};

async function openTab(tab, lang = "en") {
  fireEvent.click(await screen.findByRole("tab", { name: TABS[lang][tab] }));
}

function openForm(name, container = document.body) {
  fireEvent.click(within(container).getByRole("button", { name }));
}

function renderPanel(api, onChanged, onNotice = vi.fn()) {
  return render(
    <LanguageProvider lang="en">
      <CaseworkOperationsPanel caseId="case-1" api={api} onNotice={onNotice} onChanged={onChanged} />
    </LanguageProvider>,
  );
}

describe("Casework case graph target labels", () => {
  it("offers other cases with compatible scope in either row format", async () => {
    const api = operationApi();
    const caseOptions = [
      { id: scope.id, reference: "Source", chapterId: "ch-1", organizationId: "org-1" },
      { id: "same", reference: "Same campaign", chapterId: "ch-1", organizationId: "org-1" },
      { id: "steward", reference: "Same chapter without organization", chapter_id: "ch-1" },
      { id: "cross-chapter", reference: "Different campaign", chapterId: "ch-2", organizationId: "org-1" },
      { id: "cross-org", reference: "Different organization", chapter_id: "ch-1", organization_id: "org-2" },
      { id: "unknown-chapter", reference: "No campaign", organization_id: "org-1" },
    ].map((row) => ({ ...row, title: "Issue title" }));
    render(<LanguageProvider lang="en"><CaseworkOperationsPanel caseId={scope.id} api={api} caseOptions={caseOptions} /></LanguageProvider>);
    await openTab("signals");
    openForm("Link another issue");
    const picker = await screen.findByRole("combobox", { name: "Related issue" });
    expect(within(picker).getAllByRole("option").map((item) => item.value)).toEqual(["", "same", "steward"]);
    fireEvent.change(picker, { target: { value: "steward" } });
    setField(article("Issue graph"), "Relationship", "Same schedule");
    fireEvent.click(screen.getByRole("button", { name: "Link issues" }));
    expect(api.linkCases).toHaveBeenCalledExactlyOnceWith(scope.id, "steward", "Same schedule", "");
    await screen.findByRole("button", { name: "Link issues" });
  });

  it.each([
    ["en", "Link another issue", "Link issues", "No other loaded issues in this campaign are available to link."],
    ["es", "Vincular otro asunto", "Vincular asuntos", "No hay otros asuntos cargados de esta campaña disponibles para vincular."],
  ])("explains an empty related-case picker in %s", async (lang, opener, label, empty) => {
    const api = operationApi();
    const caseOptions = [{ id: scope.id, chapter_id: "ch-1" }, { id: "other", chapter_id: "ch-2" }, { id: "unknown-chapter" }];
    render(<LanguageProvider lang={lang}><CaseworkOperationsPanel caseId={scope.id} api={api} caseOptions={caseOptions} /></LanguageProvider>);
    await openTab("signals", lang);
    openForm(opener);
    const link = await screen.findByRole("button", { name: label });
    expect(link).toBeDisabled();
    expect(link).toHaveAccessibleDescription(empty);
    expect(screen.getByText(empty)).toBeVisible();
    fireEvent.submit(link.form);
    expect(api.linkCases).not.toHaveBeenCalled();
  });

  it.each([
    ["en", "Issue graph", ["Issue", "Management person", "Retaliation report", "Bargaining workspace"]],
    ["es", "Grafo del asunto", ["Asunto", "Persona de la gerencia", "Informe de represalias", "Espacio de negociación"]],
  ])("localizes record types in %s and preserves authorized case references", async (lang, heading, captions) => {
    const links = ["case", "management_person", "retaliation_report", "bargaining_workspace"].map((kind, index) => ({
      id: `link-${index}`, target_kind: kind, target_case_id: index === 0 ? "case-unlisted" : null,
      relationship: `Fictional relationship ${index}`, note: "Saved as written.",
    }));
    links.push({
      id: "case-reference", target_kind: "case", target_case_id: "case-visible",
      relationship: "Same schedule", note: "Chapter note.",
    });
    const api = operationApi({ loadCaseworkCase: vi.fn().mockResolvedValue({ ...caseData, links }) });
    render(<LanguageProvider lang={lang}><CaseworkOperationsPanel caseId={scope.id} api={api}
      caseOptions={[{ id: "case-visible", reference: "GR-2026-62", title: "Authorized issue" }]} /></LanguageProvider>);
    await openTab("signals", lang);
    const graph = (await screen.findByRole("heading", { name: heading })).closest("article");
    const rows = within(graph).getAllByRole("listitem");
    captions.forEach((caption, index) => {
      expect(rows[index]).toHaveTextContent(`Fictional relationship ${index} → ${caption}`);
      expect(rows[index]).toHaveTextContent("Saved as written.");
    });
    expect(rows[4]).toHaveTextContent("Same schedule → GR-2026-62");
    expect(rows[4]).toHaveTextContent("Chapter note.");
    expect(graph).not.toHaveTextContent(/management_person|retaliation_report|bargaining_workspace|case-unlisted/);
  });
});

describe("Issue tools unavailable labels", () => {
  it.each([
    ["en", "Issue tools", "Unavailable"],
    ["es", "Herramientas del asunto", "No disponible"],
  ])("keeps unfamiliar stored values out of the panel in %s", async (lang, heading, unavailable) => {
    const data = {
      ...caseData,
      alerts: [{ id: "alert", severity: "new_alert_level", message: "Check the filing date" }],
      retaliation: [{ id: "report", status: "new_report_state" }],
      reminders: [{ id: "reminder", title: "Review notes", recurrence: "every_other_day", status: "new_reminder_state" }],
      links: [{ id: "link", relationship: "Same schedule", target_kind: "new_record_type" }],
      deadlines: [{
        id: "deadline", label: "A follow-up", status: null,
        extensions: [{ id: "extension", status: "__proto__" }],
      }],
    };
    const api = operationApi({ loadCaseworkCase: vi.fn().mockResolvedValue(data) });
    render(<LanguageProvider lang={lang}><CaseworkOperationsPanel caseId={scope.id} api={api} /></LanguageProvider>);
    const panel = (await screen.findByRole("heading", { name: heading })).closest("section");
    const leaked = /new[ _](?:alert|report|reminder|record)|every[ _]other[ _]day|\[object Object\]/;
    await openTab("signals", lang);
    expect(panel).toHaveTextContent(`${unavailable} Check the filing date`);
    expect(panel).toHaveTextContent(`Same schedule → ${unavailable}`);
    expect(within(panel).getAllByText(unavailable)).toHaveLength(2);
    expect(panel).not.toHaveTextContent(leaked);
    await openTab("steps", lang);
    expect(panel).toHaveTextContent(`Review notes— · ${unavailable} · ${unavailable}`);
    expect(panel).toHaveTextContent(`A follow-up— · ${unavailable}`);
    expect(within(panel).getByText(`${unavailable}: —`)).toBeInTheDocument();
    expect(panel).not.toHaveTextContent(leaked);
  });
});

describe("CaseworkOperationsPanel write funnel reports onChanged", () => {
  it("fires onChanged once per successful non-procedure operation and never after a rejected write", async () => {
    const api = operationApi();
    const onChanged = vi.fn().mockResolvedValue(undefined);
    const onNotice = vi.fn();
    renderPanel(api, onChanged, onNotice);
    expect(await screen.findByText("Issue tools")).toBeInTheDocument();

    await openTab("steps");
    let deadline = article("Deadline center");
    openForm("New deadline", deadline);
    setField(deadline, "Deadline label", "Arbitration filing");
    setField(deadline, "Due date and time", "2026-09-10T12:00");
    fireEvent.click(within(deadline).getByRole("button", { name: "Add deadline" }));
    await waitFor(() => expect(api.createCaseDeadline).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    // The saved form is empty again, so the tab switches without a question.
    await waitFor(() => expect(within(deadline).getByLabelText("Deadline label")).toHaveValue(""));

    await openTab("signals");
    const management = article("Management behavior log");
    openForm("New observation", management);
    setField(management, "Management person", "Manager Two");
    setField(management, "Occurred", "2026-08-28T12:00");
    setField(management, "Observation", "Changed the worker assignment without notice");
    fireEvent.click(within(management).getByRole("button", { name: "Log behavior" }));
    await waitFor(() => expect(api.logManagementBehavior).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(within(management).getByLabelText("Management person")).toHaveValue(""));

    api.createCaseDeadline.mockRejectedValueOnce(new Error("deadline refused"));
    await openTab("steps");
    deadline = article("Deadline center");
    openForm("New deadline", deadline);
    setField(deadline, "Deadline label", "Second filing");
    setField(deadline, "Due date and time", "2026-09-11T12:00");
    fireEvent.click(within(deadline).getByRole("button", { name: "Add deadline" }));
    // The raw driver text never reaches the notice; the catalogue sentence does.
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith("That issue work action could not be saved."));
    expect(onNotice).not.toHaveBeenCalledWith("deadline refused");
    expect(onChanged).toHaveBeenCalledTimes(2);
    // A refused save keeps what was typed.
    expect(within(deadline).getByLabelText("Deadline label")).toHaveValue("Second filing");
  });
});

describe("CaseworkOperationsPanel records the write before the panel refresh", () => {
  // A committed case change must reach the access history even if the panel's
  // own reload never settles (network stall, or the desk closed while the
  // refresh was outstanding).
  it("fires onChanged for a case-tools write whose refresh never settles", async () => {
    const api = operationApi();
    api.loadCaseworkCase.mockResolvedValueOnce(caseData).mockReturnValue(new Promise(() => {}));
    const onChanged = vi.fn().mockResolvedValue(undefined);
    const onNotice = vi.fn();
    renderPanel(api, onChanged, onNotice);
    expect(await screen.findByText("Issue tools")).toBeInTheDocument();

    await openTab("steps");
    const deadline = article("Deadline center");
    openForm("New deadline", deadline);
    setField(deadline, "Deadline label", "Arbitration filing");
    setField(deadline, "Due date and time", "2026-09-10T12:00");
    fireEvent.click(within(deadline).getByRole("button", { name: "Add deadline" }));

    await waitFor(() => expect(api.createCaseDeadline).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(onNotice).toHaveBeenCalledWith("Issue tools updated.");
    expect(api.loadCaseworkCase).toHaveBeenCalledTimes(2);
  });
});

// BUG-UNIONGROUND-WEB-CASE-GRANT-ACCESS-ALWAYS-FAILS-20261003: the grant row's
// reason is required (8 to 500 characters), so the form asks for it and sends
// it, and the database's refusal of a short reason reads as catalogue copy.
describe("CaseworkOperationsPanel explicit access grant", () => {
  function restrictedApi(overrides = {}) {
    const api = operationApi({
      loadAccessCandidates: vi.fn().mockResolvedValue([{ userId: "staff-2", fullName: "Staff Two", roles: ["steward"] }]),
      grantCaseAccess: vi.fn().mockResolvedValue({}),
      revokeCaseAccess: vi.fn().mockResolvedValue({}),
      ...overrides,
    });
    api.loadCaseworkCase.mockResolvedValue({ ...caseData, scope: { ...scope, is_restricted: true, restriction_reason: "Sensitive witness information" }, accessGrants: [] });
    return api;
  }

  function renderIn(lang, api, onNotice) {
    return render(
      <LanguageProvider lang={lang}>
        <CaseworkOperationsPanel caseId="case-1" api={api} onNotice={onNotice} onChanged={vi.fn().mockResolvedValue(undefined)} />
      </LanguageProvider>,
    );
  }

  it.each([
    ["en", "Restricted access", "Unavailable", "Revoke"],
    ["es", "Acceso restringido", "No disponible", "Revocar"],
  ])("keeps the grant ID out of the %s display when the name cannot be loaded", async (lang, heading, unavailable, revoke) => {
    const granteeId = "2b8e1e3e-aba8-4a03-926c-d9849da63783";
    const refused = Object.assign(new Error("Coordinator access required"), { code: "42501" });
    const api = restrictedApi({ loadAccessCandidates: vi.fn().mockRejectedValue(refused) });
    api.loadCaseworkCase.mockResolvedValue({
      ...caseData, scope: { ...scope, is_restricted: true },
      accessGrants: [{ id: "grant-1", grantee_user_id: granteeId }],
    });
    renderIn(lang, api, vi.fn());
    await openTab("access", lang);
    const restriction = (await screen.findByRole("heading", { name: heading })).closest("article");
    // Revoke is on screen without opening anything.
    const button = within(restriction).getByRole("button", { name: revoke });
    expect(button.closest("p")).toHaveTextContent(unavailable);
    expect(restriction).not.toHaveTextContent(granteeId);
  });

  it("requires a reason of 8 to 500 characters and sends it with the grantee", async () => {
    const api = restrictedApi();
    const onNotice = vi.fn();
    renderIn("en", api, onNotice);
    await openTab("access");
    const restriction = await waitFor(() => article("Restricted access"));
    fireEvent.click(await within(restriction).findByRole("button", { name: "Give someone access" }));
    await within(restriction).findByRole("option", { name: "Staff Two · Committee member" });
    const reason = within(restriction).getByLabelText("Reason for access");
    expect(reason).toBeRequired();
    expect(reason).toHaveAttribute("minlength", "8");
    expect(reason).toHaveAttribute("maxlength", "500");
    setField(restriction, "Organization worker", "staff-2");
    setField(restriction, "Reason for access", "  Preparing the step 2 meeting with the worker  ");
    fireEvent.click(within(restriction).getByRole("button", { name: "Grant access" }));
    await waitFor(() => expect(api.grantCaseAccess).toHaveBeenCalledWith("case-1", "staff-2", "Preparing the step 2 meeting with the worker"));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith("Issue tools updated."));
  });

  it.each([
    ["en", "casework_grant_reason_invalid", "Give a reason of 8 to 500 characters for letting this person into the issue."],
    ["es", "casework_grant_reason_invalid", "Indica un motivo de 8 a 500 caracteres para dar a esta persona acceso al asunto."],
    ["en", "casework_grantee_cannot_use_grant", "Only a campaign lead can be given access to a restricted issue. To bring in a committee member, assign them to the issue instead."],
    ["es", "casework_grantee_cannot_use_grant", "Solo se puede dar acceso a un asunto restringido a un líder de campaña. Para incluir a un miembro del comité, asígnalo al asunto."],
  ])("shows the database's %s refusal (%s) as catalogue copy", async (lang, token, copy) => {
    const refusal = Object.assign(new Error("grant reason is required"), { code: "22023", details: token });
    const api = restrictedApi({ grantCaseAccess: vi.fn().mockRejectedValue(refusal) });
    const onNotice = vi.fn();
    renderIn(lang, api, onNotice);
    await openTab("access", lang);
    const restriction = await waitFor(() => screen.getAllByRole("heading").find((heading) => /Restricted access|Acceso restringido/.test(heading.textContent)).closest("article"));
    fireEvent.click(await within(restriction).findByRole("button", { name: lang === "en" ? "Give someone access" : "Dar acceso a alguien" }));
    await within(restriction).findByRole("option", { name: /^Staff Two ·/ });
    fireEvent.change(within(restriction).getByRole("combobox"), { target: { value: "staff-2" } });
    fireEvent.change(restriction.querySelector('textarea[name="grantReason"]'), { target: { value: "Too short" } });
    fireEvent.click(within(restriction).getByRole("button", { name: lang === "en" ? "Grant access" : "Conceder acceso" }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(copy));
    expect(onNotice).not.toHaveBeenCalledWith("grant reason is required");
  });

  it.each([
    ["en", "Restricted access", "Campaign lead, Committee member, Advisor, Admin, Campaign chair, Unavailable"],
    ["es", "Acceso restringido", "Líder de campaña, Miembro del comité, Asesor/a, Administrador/a, Presidencia de campaña, No disponible"],
  ])("names known roles and hides unfamiliar roles in the %s grant picker", async (lang, heading, roles) => {
    const api = restrictedApi({
      loadAccessCandidates: vi.fn().mockResolvedValue([
        { userId: "staff-2", fullName: "Dana Ruiz", roles: ["coordinator", "steward", "advisor", "admin", "vp", "future_role"] },
      ]),
    });
    renderIn(lang, api, vi.fn());
    await openTab("access", lang);
    const restriction = (await screen.findByRole("heading", { name: heading })).closest("article");
    fireEvent.click(await within(restriction).findByRole("button", { name: lang === "en" ? "Give someone access" : "Dar acceso a alguien" }));
    const option = await within(restriction).findByRole("option", { name: /^Dana Ruiz/ });
    expect(option).toHaveAccessibleName(`Dana Ruiz · ${roles}`);
    expect(option).toHaveValue("staff-2");
  });
});

// BUG-UNIONGROUND-WEB-CASE-RESTRICT-LOCKS-OUT-COORDINATOR-20261003: the
// database refuses a restriction that would remove the restricting person's own
// access; the panel says so in catalogue copy instead of database text.
describe("CaseworkOperationsPanel restriction self-lockout refusal", () => {
  it.each([
    ["en", "Restrict access to this issue", "Restrict issue", "Restricting this issue would remove your own access to it, so it was not restricted. Ask the issue's campaign lead, or an organization Admin, to restrict it."],
    ["es", "Restringir el acceso a este asunto", "Restringir asunto", "Restringir este asunto te quitaría el acceso a él, así que no se restringió. Pide a quien tenga el asunto asignado como líder de campaña, o a cualquier Administrador/a de la organización, que lo restrinja."],
  ])("shows the refusal as %s catalogue copy", async (lang, opener, button, copy) => {
    const refusal = Object.assign(new Error("restricting this case would remove your own access to it"), { code: "22023", details: "casework_restriction_self_lockout" });
    const api = operationApi({ setCaseRestriction: vi.fn().mockRejectedValue(refusal) });
    const onNotice = vi.fn();
    render(
      <LanguageProvider lang={lang}>
        <CaseworkOperationsPanel caseId="case-1" api={api} onNotice={onNotice} onChanged={vi.fn().mockResolvedValue(undefined)} />
      </LanguageProvider>,
    );
    await openTab("access", lang);
    openForm(opener);
    const submit = await screen.findByRole("button", { name: button });
    const form = submit.closest("form");
    fireEvent.change(form.querySelector('textarea[name="reason"]'), { target: { value: "Sensitive witness statements" } });
    fireEvent.click(submit);
    await waitFor(() => expect(api.setCaseRestriction).toHaveBeenCalledWith("case-1", true, "Sensitive witness statements", scope));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(copy));
    expect(onNotice).not.toHaveBeenCalledWith("restricting this case would remove your own access to it");
    // The refused reason is still in the open form.
    expect(form.querySelector('textarea[name="reason"]')).toHaveValue("Sensitive witness statements");
  });
});

// An earlier access fix
// (#15200): restricting, lifting a restriction and
// granting access are grievance coordinator actions. The steward's case dialog
// shows them disabled with the reason, and a server refusal reads the same.
describe("CaseworkOperationsPanel access changes are coordinator actions", () => {
  const REASON = {
    en: "Only the campaign lead can change who sees this issue.",
    es: "Solo quien sea líder de campaña puede cambiar quién ve este asunto.",
  };
  function renderSteward(lang, api) {
    return render(
      <LanguageProvider lang={lang}>
        <CaseworkOperationsPanel caseId="case-1" api={api} onNotice={vi.fn()} onChanged={vi.fn().mockResolvedValue(undefined)} canManageAccess={false} />
      </LanguageProvider>,
    );
  }

  it.each([
    ["en", "Restricted access", "Remove restriction", "Give someone access", "Revoke"],
    ["es", "Acceso restringido", "Quitar restricción", "Dar acceso a alguien", "Revocar"],
  ])("shows a steward Remove restriction, Give someone access and Revoke disabled on a restricted case in %s", async (lang, heading, unrestrict, grant, revoke) => {
    const api = operationApi({
      loadAccessCandidates: vi.fn().mockRejectedValue(Object.assign(new Error("Coordinator access required"), { code: "42501" })),
      grantCaseAccess: vi.fn().mockResolvedValue({}),
      revokeCaseAccess: vi.fn().mockResolvedValue({}),
    });
    api.loadCaseworkCase.mockResolvedValue({ ...caseData, scope: { ...scope, is_restricted: true, restriction_reason: "Sensitive witness information" }, accessGrants: [{ id: "grant-1", grantee_user_id: "staff-2" }] });
    renderSteward(lang, api);
    await openTab("access", lang);
    const article = (await screen.findByRole("heading", { name: heading })).closest("article");
    for (const name of [unrestrict, grant, revoke]) {
      const button = within(article).getByRole("button", { name });
      expect(button, name).toHaveAttribute("aria-disabled", "true");
      expect(button, name).toHaveAccessibleDescription(REASON[lang]);
      fireEvent.click(button);
    }
    // One reason under each of the three locked controls, and no note above them.
    expect(article.querySelector('[role="note"]')).toBeNull();
    expect(article.textContent.split(REASON[lang])).toHaveLength(4);
    expect(api.setCaseRestriction).not.toHaveBeenCalled();
    expect(api.revokeCaseAccess).not.toHaveBeenCalled();
    expect(article.querySelector('select[name="grantee"]')).toBeNull();
    // The generic candidate refusal line gives way to the one reason.
    expect(article).not.toHaveTextContent(/Granting explicit access is a Campaign lead action|Conceder acceso explícito corresponde/);
  });

  it.each([["en"], ["es"]])("says the database's coordinator-only refusal as %s catalogue copy", async (lang) => {
    const refusal = Object.assign(new Error("Only the campaign lead can change who sees this issue"), { code: "42501", details: "casework_access_coordinator_only" });
    const api = operationApi({ setCaseRestriction: vi.fn().mockRejectedValue(refusal) });
    const onNotice = vi.fn();
    render(
      <LanguageProvider lang={lang}>
        <CaseworkOperationsPanel caseId="case-1" api={api} onNotice={onNotice} onChanged={vi.fn().mockResolvedValue(undefined)} />
      </LanguageProvider>,
    );
    await openTab("access", lang);
    openForm(lang === "en" ? "Restrict access to this issue" : "Restringir el acceso a este asunto");
    const submit = await screen.findByRole("button", { name: lang === "en" ? "Restrict issue" : "Restringir asunto" });
    fireEvent.change(submit.closest("form").querySelector('textarea[name="reason"]'), { target: { value: "Sensitive witness statements" } });
    fireEvent.click(submit);
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(REASON[lang]));
  });

  it("is mounted locked only in the steward's case dialog", () => {
    expect(readFileSync(join(repoRoot, "src", "views", "StewardView.jsx"), "utf8")).toMatch(/<CaseworkOperationsPanel\b[^>]*canManageAccess=\{false\}/);
    expect(readFileSync(join(repoRoot, "src", "views", "CoordinatorView.jsx"), "utf8")).not.toContain("canManageAccess");
  });

  it.each([
    ["en", "Restricted access", "Restrict access to this issue"],
    ["es", "Acceso restringido", "Restringir el acceso a este asunto"],
  ])("shows a steward Restrict disabled with the reason in %s, and sends nothing", async (lang, heading, restrict) => {
    const api = operationApi();
    renderSteward(lang, api);
    await openTab("access", lang);
    const article = (await screen.findByRole("heading", { name: heading })).closest("article");
    expect(article).toHaveTextContent(REASON[lang]);
    const button = within(article).getByRole("button", { name: restrict });
    expect(button).toHaveAttribute("aria-disabled", "true");
    // #15200 follow-up: the reason is said once, under the
    // button, and the button's description is that one sentence, not twice.
    expect(button).toHaveAccessibleDescription(REASON[lang]);
    expect(article.querySelector('[role="note"]')).toBeNull();
    expect(article.textContent.split(REASON[lang])).toHaveLength(2);
    fireEvent.click(button);
    expect(article.querySelector('textarea[name="reason"]')).toBeNull();
    expect(api.setCaseRestriction).not.toHaveBeenCalled();
  });
});

describe("staff planes wire CaseworkOperationsPanel to the access log", () => {
  it("fails when a staff plane mounts CaseworkOperationsPanel without onChanged", () => {
    const viewsDir = join(repoRoot, "src", "views");
    const missing = [];
    for (const name of readdirSync(viewsDir).filter((file) => file.endsWith("View.jsx"))) {
      const source = readFileSync(join(viewsDir, name), "utf8");
      const mounts = source.match(/<CaseworkOperationsPanel\b[\s\S]*?\/>/g) || [];
      for (const mount of mounts) {
        if (!/\bonChanged\s*=/.test(mount)) missing.push(`${name}: ${mount.replace(/\s+/g, " ").slice(0, 160)}`);
      }
    }
    expect(missing).toEqual([]);
  });

  // PR #14591: a refresh reads the case and is never the saved-write
  // callback, which records updated_case under the viewer's name.
  it("fails when a staff plane gives CaseworkOperationsPanel no read-only onRefresh", () => {
    const viewsDir = join(repoRoot, "src", "views");
    const wrong = [];
    const audited = /record|updated_case|onChanged/i;
    for (const name of readdirSync(viewsDir).filter((file) => file.endsWith("View.jsx"))) {
      const source = readFileSync(join(viewsDir, name), "utf8");
      const mounts = source.match(/<CaseworkOperationsPanel\b[\s\S]*?\/>/g) || [];
      for (const mount of mounts) {
        const refresh = mount.match(/\bonRefresh=\{([^}]*)\}/)?.[1];
        if (!refresh || audited.test(refresh)) wrong.push(`${name}: ${mount.replace(/\s+/g, " ").slice(0, 160)}`);
      }
    }
    expect(wrong).toEqual([]);
    // The steward dialog hands its own onRefresh down; the desk gives it a reader.
    const steward = readFileSync(join(viewsDir, "StewardView.jsx"), "utf8");
    expect(steward).toContain("onRefresh={reloadCases}");
    const coordinator = readFileSync(join(viewsDir, "CoordinatorView.jsx"), "utf8");
    expect(coordinator).toContain("onRefresh={() => reload()}");
  });
});

// Tooling ledger 230: the Operations panel's pending mark and lock belong to
// the case a write was made for, so returning to a case whose write still runs
// shows it pending (Main started a second write there), and another case can
// write at once.
describe("CaseworkOperationsPanel writes across a case change", () => {
  it("keeps case 1 pending on return while its rename runs, writes case 2 meanwhile, and sends case 1 again once it answers", async () => {
    const answers = [];
    const api = operationApi({ renameCase: vi.fn(() => new Promise((resolve) => { answers.push(resolve); })) });
    const onNotice = vi.fn();
    // Keyed by case, as the steward's case dialog mounts it.
    const panel = (caseId) => <LanguageProvider lang="en"><CaseworkOperationsPanel key={caseId} caseId={caseId} api={api} onNotice={onNotice} onChanged={vi.fn().mockResolvedValue(undefined)} /></LanguageProvider>;
    const view = render(panel("case-1"));
    const rename = () => fireEvent.submit(screen.getByRole("button", { name: "Rename issue" }).closest("form"));
    const openRename = async () => fireEvent.click(await screen.findByRole("button", { name: "Change the title" }));
    await openRename();
    rename();
    expect(api.renameCase).toHaveBeenCalledTimes(1);
    view.rerender(panel("case-2"));
    await waitFor(() => expect(api.loadCaseworkCase).toHaveBeenLastCalledWith("case-2"));
    await openRename();
    await waitFor(() => expect(screen.getByRole("button", { name: "Rename issue" })).not.toHaveAttribute("aria-disabled"));
    rename();
    expect(api.renameCase.mock.calls.map((call) => call[0])).toEqual(["case-1", "case-2"]);
    view.rerender(panel("case-1"));
    await waitFor(() => expect(api.loadCaseworkCase).toHaveBeenLastCalledWith("case-1"));
    await openRename();
    await waitFor(() => expect(screen.getByRole("button", { name: "Rename issue" })).toHaveAttribute("aria-disabled", "true"));
    rename();
    expect(api.renameCase).toHaveBeenCalledTimes(2);
    await act(async () => { answers[0]({}); });
    await waitFor(() => expect(screen.getByRole("button", { name: "Rename issue" })).not.toHaveAttribute("aria-disabled"));
    rename();
    expect(api.renameCase).toHaveBeenCalledTimes(3);
    await act(async () => { answers[1]({}); answers[2]({}); });
  });
});
