import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NotificationsDialog } from "../src/components/Dialogs.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { notificationPresentation } from "../src/lib/notificationBody.js";
import { SearchView } from "../src/views/SearchView.jsx";

const assigner = "Ari $& León";
const en = {
  title: `${assigner} assigned you a task`,
  storedBody: "Open Tasks to see what is on your list.",
  body: "On Home, look under Assigned to you.",
};
const es = {
  title: `${assigner} te asignó una tarea`,
  storedBody: "Abre Tareas para ver tu lista.",
  body: "En Inicio, busca Asignado a ti.",
};

function notice(copy, key) {
  return {
    id: "assignment", kind: "tasks", copy_key: key, title: copy.title, body: copy.storedBody,
    created_at: "2026-12-03T15:00:00Z", read_at: null,
  };
}

function dialog(lang, row) {
  return (
    <LanguageProvider lang={lang}>
      <NotificationsDialog notifications={[row]} onOpenDestination={vi.fn()} onReadAll={vi.fn()} onClose={vi.fn()} />
    </LanguageProvider>
  );
}

describe("website task assignment notice language", () => {
  it.each([["keyed", "task.assigned"], ["unkeyed", null]])("switches the %s notice and preserves the assigner’s name", (_label, key) => {
    const { rerender } = render(dialog("en", notice(en, key)));
    expect(screen.getByText(en.body)).toBeVisible();

    rerender(dialog("es", notice(en, key)));
    const article = within(screen.getByText(es.title).closest("article"));
    expect(article.getByText(es.body)).toBeVisible();
    expect(article.queryByRole("button")).toBeNull();

    rerender(dialog("en", notice(es, key)));
    expect(screen.getByText(en.title)).toBeVisible();
    expect(screen.getByText(en.body)).toBeVisible();
  });

  it("keeps authored and unmatched notices as stored", () => {
    const row = notice(en, "task.assigned");
    const rows = [
      { ...row, kind: "general" },
      { ...row, copy_key: "task.watched" },
      { ...row, title: "Assigned work from your chapter" },
      { ...row, title: " assigned you a task" },
      { ...row, title: "Ari\nLeón assigned you a task" },
      { ...row, body: es.storedBody },
      { ...row, copy_key: null, body: en.storedBody + " Ask your steward for help." },
    ];
    for (const other of rows) {
      expect(notificationPresentation(other, { lang: "es" })).toEqual({ title: other.title, body: other.body });
    }
  });

  it("finds the notice by both titles with Spanish Home directions in Search", () => {
    const onOpenResult = vi.fn();
    render(
      <LanguageProvider lang="es">
        <SearchView data={{ notifications: [notice(en, "task.assigned")] }} onOpenResult={onOpenResult} />
      </LanguageProvider>,
    );
    const search = screen.getByRole("searchbox");
    fireEvent.change(search, { target: { value: en.title } });
    const resultName = /te asignó una tarea/;
    expect(screen.getByRole("button", { name: resultName })).toHaveTextContent(es.body);
    fireEvent.change(search, { target: { value: es.title } });
    fireEvent.click(screen.getByRole("button", { name: resultName }));
    expect(onOpenResult).toHaveBeenCalledExactlyOnceWith({ notifications: true });
  });
});
