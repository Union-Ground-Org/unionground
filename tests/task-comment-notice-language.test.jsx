import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NotificationsDialog } from "../src/components/Dialogs.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { notificationPresentation } from "../src/lib/notificationBody.js";
import { SearchView } from "../src/views/SearchView.jsx";

const commenter = "Ari $& León";
const en = ["New task comment", `${commenter} added an update to a task you follow.`];
const es = ["Nuevo comentario de tarea", `${commenter} agregó una actualización a una tarea que sigues.`];

function notice([title, body], key) {
  return { id: "task-comment", kind: "tasks", copy_key: key, title, body,
    created_at: "2026-12-03T15:00:00Z", read_at: null };
}

function dialog(lang, row) {
  return (
    <LanguageProvider lang={lang}>
      <NotificationsDialog notifications={[row]} onOpenDestination={vi.fn()} onReadAll={vi.fn()} onClose={vi.fn()} />
    </LanguageProvider>
  );
}

describe("website task comment notice language", () => {
  it.each([["keyed", "task.comment"], ["unkeyed", null]])("switches the %s notice and preserves the commenter’s name", (_label, key) => {
    const { rerender } = render(dialog("en", notice(en, key)));
    expect(screen.getByText(en[0])).toBeVisible();
    expect(screen.getByText(en[1])).toBeVisible();

    rerender(dialog("es", notice(en, key)));
    const article = within(screen.getByText(es[0]).closest("article"));
    expect(article.getByText(es[1])).toBeVisible();
    expect(article.queryByRole("button")).toBeNull();

    rerender(dialog("en", notice(es, key)));
    expect(screen.getByText(en[0])).toBeVisible();
    expect(screen.getByText(en[1])).toBeVisible();
  });

  it("keeps authored and unmatched notices as stored", () => {
    const row = notice(en, "task.comment");
    const rows = [
      { ...row, kind: "general" },
      { ...row, copy_key: "task.watched" },
      { ...row, title: "Comment from your chapter" },
      { ...row, body: " added an update to a task you follow." },
      { ...row, body: es[1] },
      { ...row, copy_key: null, body: "Please ask the chapter to follow up." },
      { ...row, copy_key: null, body: en[1] + " Please call before Friday." },
    ];
    for (const other of rows) {
      expect(notificationPresentation(other, { lang: "es" })).toEqual({ title: other.title, body: other.body });
    }
  });

  it("finds the notice by either title and displays the Spanish copy in Search", () => {
    const onOpenResult = vi.fn();
    render(
      <LanguageProvider lang="es">
        <SearchView data={{ notifications: [notice(en, "task.comment")] }} onOpenResult={onOpenResult} />
      </LanguageProvider>,
    );
    const search = screen.getByRole("searchbox");
    fireEvent.change(search, { target: { value: en[0] } });
    const resultName = /Nuevo comentario de tarea/;
    expect(screen.getByRole("button", { name: resultName })).toHaveTextContent(es[1]);
    fireEvent.change(search, { target: { value: es[0] } });
    fireEvent.click(screen.getByRole("button", { name: resultName }));
    expect(onOpenResult).toHaveBeenCalledExactlyOnceWith({ notifications: true });
  });
});
