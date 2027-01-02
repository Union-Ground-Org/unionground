import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { loadMemberApp } from "../src/lib/memberApi.js";
import { DEMO_TASK_TEMPLATES } from "../src/lib/taskTemplates.js";
import { TasksView } from "../src/views/TasksView.jsx";
import { createMemberBackendHarness } from "./helpers/memberBackendHarness.js";

const templates = "rpc:list_chapter_task_templates";
const reviewers = "rpc:list_chapter_task_template_reviewers";

it.each([
  ["en", "Use a template", /Review or Approval/, "Reviewer", "Task title", "Try again", "Task templates could not be loaded.", "Template reviewers could not be loaded."],
  ["es", "Usar una plantilla", /Revisión o aprobación/, "Persona revisora", "Título de la tarea", "Reintentar", "No se pudieron cargar las plantillas de tareas.", "No se pudo cargar la lista de personas revisoras."],
])("retries template and reviewer reads separately and keeps a typed title (%s)", async (lang, open, select, reviewer, title, tryAgain, templateFailure, reviewerFailure) => {
  const { state, scopedClient, user } = createMemberBackendHarness();
  const member = user("task-steward");
  const client = scopedClient(member, () => null);
  const read = () => loadMemberApp(client, member);
  state.rows["table:member_roles"] = [{ role: "steward" }];
  state.rows["rpc:get_staff_mfa_standing"] = { assured: true };
  state.rows[templates] = DEMO_TASK_TEMPLATES;
  state.rows[reviewers] = [{ id: "reviewer-1", fullName: "Tamarack reviewer" }];
  state.fail = templates;
  const retry = vi.fn(async (resource) => {
    state.fail = resource === templates ? reviewers : null;
    view.rerender(ui(await read()));
  });
  const create = vi.fn();
  const ui = (data) => <LanguageProvider lang={lang}><TasksView data={data} staffAccess retrySnapshot={retry} onCreateTaskFromTemplate={create} /></LanguageProvider>;
  const view = render(ui(await read()));
  fireEvent.click(screen.getByRole("button", { name: open }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByRole("alert")).toHaveTextContent(templateFailure);
  fireEvent.click(dialog.getByRole("button", { name: tryAgain }));
  expect(retry).toHaveBeenCalledWith(templates);
  fireEvent.click(await dialog.findByRole("button", { name: select }));
  fireEvent.change(dialog.getByRole("textbox", { name: title }), { target: { value: "Review a proposal" } });
  expect(dialog.getByRole("alert")).toHaveTextContent(reviewerFailure);
  expect(dialog.queryByRole("combobox", { name: reviewer })).not.toBeInTheDocument();
  fireEvent.click(dialog.getByRole("button", { name: tryAgain }));
  expect(retry).toHaveBeenLastCalledWith(reviewers);
  expect(await dialog.findByRole("combobox", { name: reviewer })).toHaveTextContent("Tamarack reviewer");
  expect(dialog.getByRole("textbox", { name: title })).toHaveValue("Review a proposal");
  expect(create).not.toHaveBeenCalled();
});
