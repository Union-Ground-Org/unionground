import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NotificationsDialog } from "../src/components/Dialogs.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { notificationPresentation } from "../src/lib/notificationBody.js";
import { SearchView } from "../src/views/SearchView.jsx";

const en = {
  title: "A task you watch changed",
  storedBody: "A task you watch was updated. Open Tasks for the details.",
  body: "A task you watch was updated.",
};
const es = {
  title: "Cambió una tarea que sigues",
  storedBody: "Se actualizó una tarea que sigues. Abre Tareas para ver los detalles.",
  body: "Se actualizó una tarea que sigues.",
};

function notice(copy, key) {
  return { id: "watched", kind: "tasks", copy_key: key, title: copy.title, body: copy.storedBody,
    created_at: "2026-12-03T15:00:00Z", read_at: null };
}

function dialog(lang, row) {
  return (
    <LanguageProvider lang={lang}>
      <NotificationsDialog notifications={[row]} onOpenDestination={vi.fn()} onReadAll={vi.fn()} onClose={vi.fn()} />
    </LanguageProvider>
  );
}

describe("web watched-task notice language", () => {
  it.each([["keyed", "task.watched"], ["unkeyed", null]])("switches the %s app notice between English and Spanish", (_label, key) => {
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

  it("keeps authored or mixed pairs, other kinds, and other keys as stored", () => {
    const row = notice(en, "task.watched");
    const rows = [
      { ...row, kind: "general" },
      { ...row, copy_key: "other.notice" },
      { ...row, title: "My task update" },
      { ...row, copy_key: null, body: en.storedBody + " Ask your campaign what changed." },
      { ...row, body: es.storedBody },
    ];
    for (const other of rows) {
      expect(notificationPresentation(other, { lang: "es" })).toEqual({ title: other.title, body: other.body });
    }
  });

  it("finds the notice by both titles and shows the current Spanish wording in Search", () => {
    const openResult = vi.fn();
    render(
      <LanguageProvider lang="es">
        <SearchView data={{ notifications: [notice(en, null)] }} onOpenResult={openResult} />
      </LanguageProvider>,
    );
    const search = screen.getByRole("searchbox");
    const name = new RegExp(es.title);
    fireEvent.change(search, { target: { value: en.title } });
    expect(screen.getByRole("button", { name })).toHaveTextContent(es.body);
    fireEvent.change(search, { target: { value: es.title } });
    fireEvent.click(screen.getByRole("button", { name }));
    expect(openResult).toHaveBeenCalledExactlyOnceWith({ notifications: true });
  });
});
