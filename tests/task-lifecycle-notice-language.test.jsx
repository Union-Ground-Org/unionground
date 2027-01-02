import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NotificationsDialog } from "../src/components/Dialogs.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { notificationPresentation } from "../src/lib/notificationBody.js";
import { SearchView } from "../src/views/SearchView.jsx";

const templates = [
  {
    key: "task.deleted",
    en: ["A task was archived", " archived a task that was on your list."],
    es: ["Se archivó una tarea", " archivó una tarea que estaba en tu lista."],
  },
  {
    key: "task.restored",
    en: ["A task is back on your list", " restored an archived task."],
    es: ["Una tarea volvió a tu lista", " restauró una tarea archivada."],
  },
  {
    key: "task.unassigned",
    en: ["A task moved off your list", " reassigned it. Nothing is owed by you."],
    es: ["Una tarea salió de tu lista", " la reasignó. No te corresponde nada."],
  },
];

const legacyTemplates = [
  {
    key: "task.deleted",
    en: ["A task was removed", " deleted a task that was on your list."],
    es: ["Se eliminó una tarea", " eliminó una tarea que estaba en tu lista."],
  },
  {
    key: "task.restored",
    en: ["A task is back on your list", " restored a task that had been removed."],
    es: ["Una tarea volvió a tu lista", " restauró una tarea que había sido eliminada."],
  },
];

function notice(copy, lang, name = "Ari León") {
  const [title, suffix] = copy[lang];
  return {
    id: copy.key, kind: "tasks", copy_key: copy.key, title, body: name + suffix,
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

describe("website task archive, restore and reassignment notice language", () => {
  it.each(templates)("switches $key and preserves a name with template words and $&", (copy) => {
    const name = "Ari $& León" + copy.en[1];
    const en = notice(copy, "en", name);
    const es = notice(copy, "es", name);
    const { rerender } = render(dialog("en", en));
    expect(screen.getByText(en.body)).toBeVisible();

    rerender(dialog("es", en));
    const article = within(screen.getByText(es.title).closest("article"));
    expect(article.getByText(es.body)).toBeVisible();
    expect(article.queryByRole("button")).toBeNull();

    rerender(dialog("en", es));
    expect(screen.getByText(en.title)).toBeVisible();
    expect(screen.getByText(en.body)).toBeVisible();
  });

  it.each(legacyTemplates)("shows older $key notices in the reader’s language", (copy) => {
    const current = templates.find(({ key }) => key === copy.key);
    const name = "Ari $& León" + copy.en[1];
    const { rerender } = render(dialog("es", notice(copy, "en", name)));
    const es = notice(current, "es", name);
    expect(screen.getByText(es.title)).toBeVisible();
    expect(screen.getByText(es.body)).toBeVisible();

    rerender(dialog("en", notice(copy, "es", name)));
    const en = notice(current, "en", name);
    expect(screen.getByText(en.title)).toBeVisible();
    expect(screen.getByText(en.body)).toBeVisible();
  });

  it("keeps near matches and unrelated notices as stored", () => {
    for (const copy of [...templates, ...legacyTemplates]) {
      const en = notice(copy, "en");
      const rows = [
        { ...en, title: en.title.replace("task", "job") },
        { ...en, body: en.body.replace(/\w+\.$/u, "somewhere.") },
        notice(copy, "en", " \t"),
        { ...en, kind: "general" },
        { ...en, copy_key: null },
        { ...en, copy_key: "task.comment" },
        { ...en, body: notice(copy, "es").body },
      ];
      for (const row of rows) {
        expect(notificationPresentation(row, { lang: "es" })).toEqual({ title: row.title, body: row.body });
      }
    }
  });

  it.each([["current", templates], ["older", legacyTemplates]])("finds %s notices by both titles in Search", (_label, copies) => {
    const onOpenResult = vi.fn();
    const notifications = copies.map((copy) => notice(copy, "en"));
    render(
      <LanguageProvider lang="es">
        <SearchView data={{ notifications }} onOpenResult={onOpenResult} />
      </LanguageProvider>,
    );
    const search = screen.getByRole("searchbox");
    for (const copy of copies) {
      const en = notice(copy, "en");
      const es = notice(templates.find(({ key }) => key === copy.key), "es");
      const name = new RegExp(es.title);
      fireEvent.change(search, { target: { value: en.title } });
      expect(screen.getByRole("button", { name })).toHaveTextContent(es.body);
      fireEvent.change(search, { target: { value: es.title } });
      fireEvent.click(screen.getByRole("button", { name }));
    }
    expect(onOpenResult).toHaveBeenCalledTimes(copies.length);
    expect(onOpenResult).toHaveBeenLastCalledWith({ notifications: true });
  });
});
