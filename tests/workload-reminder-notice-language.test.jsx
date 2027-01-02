import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NotificationsDialog } from "../src/components/Dialogs.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { notificationPresentation } from "../src/lib/notificationBody.js";
import { SearchView } from "../src/views/SearchView.jsx";

const english = {
  title: "Workload reminder",
  body: "You scheduled this reminder to log your workload. Open Workload log to add an entry.",
};
const spanish = {
  title: "Recordatorio de carga de trabajo",
  body: "Programaste este recordatorio para registrar tu carga de trabajo. Abre Registro de carga para añadir una entrada.",
};

// What people read: the stored words, with this edition's name for the page.
const shown = (copy) => copy.body
  .replace("Open Workload log to", "Open Workplace log to")
  .replace("Abre Registro de carga para", "Abre Registro del centro de trabajo para");

function reminder({ title, body }) {
  return { id: "scheduled-reminder", kind: "workload", workload_event: "reminder", title, body, read_at: null };
}

function dialog(lang, row) {
  return (
    <LanguageProvider lang={lang}>
      <NotificationsDialog notifications={[row]} onReadAll={vi.fn()} onClose={vi.fn()} />
    </LanguageProvider>
  );
}

describe("scheduled workload reminder language on the website", () => {
  it.each([
    { from: "en", to: "es", stored: english, displayed: spanish },
    { from: "es", to: "en", stored: spanish, displayed: english },
  ])("shows a $from reminder in $to after switching languages", ({ from, to, stored, displayed }) => {
    const row = reminder({ title: stored.title, body: stored.body });
    const { rerender } = render(dialog(from, row));
    expect(screen.getByText(stored.title)).toBeVisible();
    expect(screen.getByText(shown(stored))).toBeVisible();
    rerender(dialog(to, row));
    expect(screen.getByText(displayed.title)).toBeVisible();
    expect(screen.getByText(shown(displayed))).toBeVisible();
  });

  it("keeps a receipt, authored notices, and mismatched title/body pairs as stored", () => {
    const row = reminder(english);
    const otherRows = [
      { ...row, workload_event: "receipt", title: "Workload log received", body: "Your workload log receipt is #1a2b3c4d." },
      { ...row, workload_event: null },
      { ...row, kind: "general" },
      { ...row, title: "Reminder from your chapter" },
      { ...row, body: english.body + " Ask your steward to help." },
      { ...row, body: spanish.body },
    ];
    for (const other of otherRows) {
      expect(notificationPresentation(other, { lang: "es" })).toEqual({ title: other.title, body: other.body });
    }
  });

  it("shows the translated reminder in Search for either title", () => {
    const onOpenResult = vi.fn();
    render(
      <LanguageProvider lang="es">
        <SearchView data={{ notifications: [reminder(english)] }} onOpenResult={onOpenResult} />
      </LanguageProvider>,
    );
    const query = screen.getByRole("searchbox");
    const name = new RegExp(spanish.title);
    fireEvent.change(query, { target: { value: english.title } });
    expect(screen.getByRole("button", { name })).toHaveTextContent(shown(spanish));
    fireEvent.change(query, { target: { value: spanish.title } });
    fireEvent.click(screen.getByRole("button", { name }));
    expect(onOpenResult).toHaveBeenCalledExactlyOnceWith({ notifications: true });
  });
});
