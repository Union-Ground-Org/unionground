import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NotificationsDialog } from "../src/components/Dialogs.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { notificationPresentation } from "../src/lib/notificationBody.js";
import { SearchView } from "../src/views/SearchView.jsx";

const taskTitle = "Reminder for the $& potluck. Open Reminders for details.";
const eventTitle = "Recordatorio para el mercadillo";
const name = "Ana $& {value}";
const notices = [
  {
    key: "workflow.reminder.task",
    kind: "general",
    en: ["Task reminder", `Reminder for ${taskTitle}. Open Reminders for details.`],
    es: ["Recordatorio de tarea", `Recordatorio para ${taskTitle}. Abre Recordatorios para ver los detalles.`],
  },
  {
    key: "workflow.reminder.event",
    kind: "general",
    en: ["Meeting reminder", `Reminder for ${eventTitle}. Open Reminders for details.`],
    es: ["Recordatorio de reunión", `Recordatorio para ${eventTitle}. Abre Recordatorios para ver los detalles.`],
  },
  {
    key: "case.note.mention",
    kind: "cases",
    en: [`${name} mentioned you on an issue note`, "Open Issue work to read the note."],
    es: [`${name} te mencionó en una nota de un asunto`, "Abre Seguimiento de asuntos para leer la nota."],
  },
];

function storedNotice({ key, kind }, [title, body]) {
  return { id: key, copy_key: key, kind, title, body, read_at: null };
}

function dialog(lang, row) {
  return (
    <LanguageProvider lang={lang}>
      <NotificationsDialog notifications={[row]} onReadAll={vi.fn()} onClose={vi.fn()} />
    </LanguageProvider>
  );
}

describe("website task and event reminders and case-note mentions", () => {
  it.each(notices)("shows the exact $key template in the reader's language", (notice) => {
    const english = storedNotice(notice, notice.en);
    const spanish = storedNotice(notice, notice.es);
    const { rerender } = render(dialog("es", english));
    expect(within(screen.getByText(spanish.title).closest("article")).getByText(spanish.body)).toBeVisible();
    rerender(dialog("en", spanish));
    expect(within(screen.getByText(english.title).closest("article")).getByText(english.body)).toBeVisible();
  });

  it.each(notices)("finds $key in Search by either title", (notice) => {
    const english = storedNotice(notice, notice.en);
    const [spanishTitle, spanishBody] = notice.es;
    render(
      <LanguageProvider lang="es">
        <SearchView data={{ notifications: [english] }} onOpenResult={vi.fn()} />
      </LanguageProvider>,
    );
    for (const title of [english.title, spanishTitle]) {
      fireEvent.change(screen.getByRole("searchbox"), { target: { value: title } });
      expect(screen.getByRole("button", { name: (label) => label.includes(spanishTitle) })).toHaveTextContent(spanishBody);
    }
  });

  it.each(notices)("keeps $key copy when the kind, key, title or body does not match", (notice) => {
    const row = storedNotice(notice, notice.en);
    for (const other of [
      { ...row, kind: "events" },
      { ...row, copy_key: null },
      { ...row, copy_key: "workflow.reminder.personal" },
      { ...row, title: `${row.title} update` },
      { ...row, body: row.body.replace(/Open ([^.]+\.)$/, "Check $1") },
      { ...row, body: notice.es[1] },
    ]) {
      expect(notificationPresentation(other, { lang: "es" })).toEqual({ title: other.title, body: other.body });
    }
  });

  it.each([
    storedNotice(notices[0], ["Task reminder", "Reminder for  . Open Reminders for details."]),
    storedNotice(notices[2], ["  mentioned you on an issue note", "Open Casework to read the note."]),
  ])("keeps the stored $copy_key when the inserted value is blank", (row) => {
    expect(notificationPresentation(row, { lang: "es" })).toEqual({ title: row.title, body: row.body });
  });
});
