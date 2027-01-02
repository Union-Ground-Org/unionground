import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CaseworkOperationsPanel } from "../src/components/CaseworkOperationsPanel.jsx";
import { TaskCheckoffPanel } from "../src/views/TaskCheckoffPanel.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { MemberApiError } from "../src/lib/memberApiError.js";

// The class found after #15486: three website case
// screens throw away what was typed when a reload fails. A reload that only
// fails keeps the last content and the typing, says it could not be read again
// and may be out of date, confirms a save that went through, and offers Try
// again. A refusal, a sign-out, or a change of person, organization, chapter,
// role or case clears it. A failed first load looks as it does today.

const offline = () => new TypeError("Failed to fetch");
const refusal = (code) => new MemberApiError("Read", { code, message: "refused" });

const languages = [
  ["en", {
    tools: "Issue tools", toolsUnavailable: "Issue tools are unavailable.", toolsSaved: "Issue tools updated.",
    toolsStale: "Issue tools could not be read again. What you see here may be out of date.",
    ulpTitle: "Unfair labor practice (ULP) filing window", ulpUnavailable: "ULP deadlines could not be loaded.",
    ulpStale: "The unfair labor practice filing window could not be read again. What you see here may be out of date.",
    ulpSaved: "Saved.",
    checkoff: "Worker check-off list", checkoffStale: "The worker check-off list could not be read again. What you see here may be out of date.",
    checkoffStaleSaved: "Saved. The worker check-off list could not be read again. What you see here may be out of date.",
    checkoffStaleWrite: "Someone else updated this worker first. The worker check-off list could not be read again. What you see here may be out of date.",
    retry: "Try again", refresh: "Refresh", rename: "Change the title", newTitle: "New title", renameAction: "Rename issue",
    incident: "New incident", incidentDate: "Incident or discipline date", note: "Note (optional)", flag: "Flag retaliation incident",
    addNote: "Add note", noteLabel: "Note", saveNote: "Save note",
  }],
  ["es", {
    tools: "Herramientas del asunto", toolsUnavailable: "Las herramientas del asunto no están disponibles.", toolsSaved: "Herramientas del asunto actualizadas.",
    toolsStale: "No se pudieron volver a cargar las herramientas del asunto. Lo que ves aquí puede no estar al día.",
    ulpTitle: "Plazo para un cargo por práctica laboral injusta (ULP)", ulpUnavailable: "No se pudieron cargar los plazos ULP.",
    ulpStale: "No se pudo volver a cargar el plazo para un cargo por práctica laboral injusta. Lo que ves aquí puede no estar al día.",
    ulpSaved: "Guardado.",
    checkoff: "Lista de verificación de trabajadores", checkoffStale: "No se pudo volver a cargar la lista de verificación de trabajadores. Lo que ves aquí puede no estar al día.",
    checkoffStaleSaved: "Guardado. No se pudo volver a cargar la lista de verificación de trabajadores. Lo que ves aquí puede no estar al día.",
    checkoffStaleWrite: "Otra persona actualizó a este trabajador primero. No se pudo volver a cargar la lista de verificación de trabajadores. Lo que ves aquí puede no estar al día.",
    retry: "Intentar de nuevo", refresh: "Actualizar", rename: "Cambiar el título", newTitle: "Nuevo título", renameAction: "Cambiar título",
    incident: "Nuevo incidente", incidentDate: "Fecha del incidente o de la medida disciplinaria", note: "Nota (opcional)", flag: "Señalar incidente de represalia",
    addNote: "Agregar nota", noteLabel: "Nota", saveNote: "Guardar nota",
  }],
];

const caseData = {
  scope: { id: "case-1", organization_id: "org-1", chapter_id: "chapter-1", title: "Night overtime", is_restricted: false, step: "step_1", status: "active", case_type: "grievance" },
  strength: [], deadlines: [], checklists: [], transitions: [], alerts: [], management: [], retaliation: [], links: [], reminders: [], accessGrants: [],
};
const readAgain = { ...caseData, scope: { ...caseData.scope, title: "Night overtime, read again" } };

function toolsApi() {
  return {
    loadCaseworkCase: vi.fn().mockResolvedValue(caseData),
    renameCase: vi.fn().mockResolvedValue({}),
  };
}

const member = "steward-me";
const checkoffEntry = { id: "entry-1", memberUserId: "m-1", memberName: "Member 1", assignedStewardId: member, assignedStewardName: "Me Steward", status: "follow_up", note: "", actionedBy: member, actionedByName: "Me Steward" };
const checkoffList = { enabled: true, list: { taskId: "task-1", mode: "shared", status: "open", createdBy: member, canManage: true, entries: [checkoffEntry] } };

function checkoffClient(listRead = checkoffList) {
  const calls = [];
  const client = { rpc: vi.fn(async (name) => {
    calls.push(name);
    if (name === "get_task_checkoff_list") {
      const next = client.reads.shift();
      if (next instanceof Error) return { data: null, error: { message: next.message, code: next.code ?? "" } };
      return { data: next ?? listRead, error: null };
    }
    if (name === "set_task_checkoff_entry") {
      const next = client.writes.shift();
      if (next instanceof Error) return { data: null, error: { message: next.message, code: next.code ?? "" } };
      return { data: next ?? { ...checkoffList, list: { ...checkoffList.list, entries: [{ ...checkoffEntry, note: "Shift change" }] } }, error: null };
    }
    return { data: null, error: { message: "unexpected" } };
  }), reads: [], writes: [], calls };
  return client;
}

describe.each(languages)("a failed reload of the website case screens (%s)", (lang, words) => {
  const wrap = (node) => <LanguageProvider lang={lang}>{node}</LanguageProvider>;
  const click = (element) => fireEvent.click(element);

  describe("case tools", () => {
    async function open(api = toolsApi()) {
      const onNotice = vi.fn();
      const view = render(wrap(<CaseworkOperationsPanel caseId="case-1" api={api} onNotice={onNotice} />));
      await screen.findByText("Night overtime");
      return { api, onNotice, view };
    }
    async function typeTitle() {
      click(screen.getByRole("button", { name: words.rename }));
      fireEvent.change(screen.getByLabelText(words.newTitle), { target: { value: "Night overtime, rewritten" } });
    }

    it("keeps the typed title after a save whose reload fails, confirms the save, and offers Try again", async () => {
      const { api, onNotice } = await open();
      await typeTitle();
      api.loadCaseworkCase.mockRejectedValueOnce(offline());
      fireEvent.submit(screen.getByLabelText(words.newTitle).closest("form"));
      expect(await screen.findByRole("alert")).toHaveTextContent(words.toolsStale);
      expect(screen.queryByText(words.toolsUnavailable)).toBeNull();
      expect(screen.getByText("Night overtime")).toBeVisible();
      expect(screen.getByLabelText(words.newTitle)).toHaveValue("Night overtime, rewritten");
      // The desk keeps one notice, so the confirmation is said first and then
      // replaced once the reload is known to have failed.
      await waitFor(() => expect(onNotice).toHaveBeenLastCalledWith(`${words.toolsSaved} ${words.toolsStale}`));

      api.loadCaseworkCase.mockResolvedValueOnce(readAgain);
      const retry = screen.getByRole("button", { name: words.retry });
      retry.focus();
      click(retry);
      await screen.findByText("Night overtime, read again");
      expect(screen.queryByRole("button", { name: words.retry })).toBeNull();
      expect(screen.getByRole("region", { name: words.tools })).toHaveFocus();
    });

    it("keeps the typed title when Refresh fails, and clears it for another case", async () => {
      const { api, onNotice, view } = await open();
      await typeTitle();
      api.loadCaseworkCase.mockRejectedValueOnce(offline());
      click(screen.getByRole("button", { name: words.refresh }));
      expect(await screen.findByRole("alert")).toHaveTextContent(words.toolsStale);
      expect(onNotice).not.toHaveBeenCalled();
      expect(screen.getByLabelText(words.newTitle)).toHaveValue("Night overtime, rewritten");
      api.loadCaseworkCase.mockRejectedValueOnce(offline());
      view.rerender(wrap(<CaseworkOperationsPanel caseId="case-2" api={api} onNotice={onNotice} />));
      await screen.findByText(words.toolsUnavailable);
      expect(screen.queryByText("Night overtime")).toBeNull();
    });

    it.each([
      ["a permission refusal", () => refusal("42501")],
      ["an ended session", () => refusal("PGRST301")],
      ["a case that is gone", () => refusal("P0002")],
    ])("clears the case tools when the reload is answered with %s", async (_name, error) => {
      const { api } = await open();
      await typeTitle();
      api.loadCaseworkCase.mockRejectedValueOnce(error());
      click(screen.getByRole("button", { name: words.refresh }));
      await screen.findByText(words.toolsUnavailable);
      expect(screen.queryByText(words.toolsStale)).toBeNull();
      expect(screen.queryByText("Night overtime")).toBeNull();
    });

    it("shows today's error when the first load fails", async () => {
      const api = toolsApi();
      api.loadCaseworkCase.mockRejectedValueOnce(offline());
      render(wrap(<CaseworkOperationsPanel caseId="case-1" api={api} />));
      expect(await screen.findByText(words.toolsUnavailable)).toBeVisible();
      expect(screen.queryByText(words.toolsStale)).toBeNull();
    });
  });

  describe("the worker check-off list", () => {
    it("keeps the note when a save is out of date and the reload fails, and offers Try again", async () => {
      const client = checkoffClient();
      render(wrap(<TaskCheckoffPanel client={client} taskId="task-1" memberId={member} />));
      click(await screen.findByRole("button", { name: words.addNote }));
      fireEvent.change(screen.getByLabelText(words.noteLabel), { target: { value: "Shift change" } });
      client.writes.push(Object.assign(new Error("checkoff:stale"), { code: "PT409" }));
      client.reads.push(offline());
      click(screen.getByRole("button", { name: words.saveNote }));
      expect(await screen.findByRole("alert")).toHaveTextContent(words.checkoffStaleWrite);
      expect(screen.getByLabelText(words.noteLabel)).toHaveValue("Shift change");
      expect(screen.getByRole("button", { name: words.retry })).toBeVisible();

      client.reads.push({ ...checkoffList, list: { ...checkoffList.list, entries: [{ ...checkoffEntry, note: "Shift change" }] } });
      click(screen.getByRole("button", { name: words.retry }));
      await screen.findByText("Shift change");
      expect(screen.queryByText(words.checkoffStale)).toBeNull();
    });

    it("shows nothing, as today, when the first read fails", async () => {
      const client = checkoffClient();
      client.reads.push(offline());
      const { container } = render(wrap(<TaskCheckoffPanel client={client} taskId="task-1" memberId={member} />));
      await waitFor(() => expect(client.rpc).toHaveBeenCalled());
      expect(container).toBeEmptyDOMElement();
      expect(screen.queryByText(words.checkoffStale)).toBeNull();
    });

    it("clears the list when the reload is refused", async () => {
      const client = checkoffClient();
      render(wrap(<TaskCheckoffPanel client={client} taskId="task-1" memberId={member} />));
      click(await screen.findByRole("button", { name: words.addNote }));
      fireEvent.change(screen.getByLabelText(words.noteLabel), { target: { value: "Shift change" } });
      client.writes.push(Object.assign(new Error("checkoff:stale"), { code: "PT409" }));
      client.reads.push(refusal("42501"));
      click(screen.getByRole("button", { name: words.saveNote }));
      await waitFor(() => expect(screen.queryByLabelText(words.noteLabel)).toBeNull());
      expect(screen.queryByText(words.checkoff)).toBeNull();
    });
  });
});
