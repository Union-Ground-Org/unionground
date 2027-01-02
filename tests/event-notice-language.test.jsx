import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NotificationsDialog } from "../src/components/Dialogs.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { SearchView } from "../src/views/SearchView.jsx";

const eventPosted = {
  id: "posted", kind: "events", copy_key: "event.created",
  title: "New union meeting", body: "A new meeting was posted. Open Meetings for the details.",
  created_at: "2026-12-02T09:00:00Z", read_at: null,
};
const eventReminder = {
  ...eventPosted, id: "upcoming", copy_key: "event.reminder",
  title: "Meeting coming up",
  body: "A meeting you RSVPed to starts within the next day. Open Meetings for the details.",
};
const spanishPosted = {
  ...eventPosted, title: "Nueva reunión sindical",
  body: "Se publicó una nueva reunión. Abre Reuniones para ver los detalles.",
};
const spanishReminder = {
  ...eventReminder, title: "Reunión próxima",
  body: "Una reunión a la que confirmaste asistencia comienza en las próximas 24 horas. Abre Reuniones para ver los detalles.",
};

function dialog(lang, notifications, onOpenDestination) {
  return (
    <LanguageProvider lang={lang}>
      <NotificationsDialog notifications={notifications} onOpenDestination={onOpenDestination}
        onReadAll={vi.fn()} onClose={vi.fn()} />
    </LanguageProvider>
  );
}

describe("web event notice language", () => {

  it("preserves authored notices and incomplete template matches", () => {
    const authored = { ...eventReminder, id: "authored", body: `${eventReminder.body} Bring a notebook.` };
    const personal = {
      ...eventReminder, id: "personal", copy_key: "workflow.reminder.event", title: "Meeting reminder",
      body: "Reminder for Transportation & Facilities: work allocation discussion. Open Reminders for details.",
    };
    render(dialog("es", [
      authored, personal,
      { ...eventReminder, id: "no-key", copy_key: null },
      { ...eventReminder, id: "other-key", copy_key: "event.created" },
      { ...eventReminder, id: "other-kind", kind: "general" },
      { ...eventReminder, id: "other-title", title: "Training reminder" },
    ]));
    expect(screen.getByText(authored.body)).toBeVisible();
    expect(screen.getByText(personal.body)).toBeVisible();
    expect(screen.getAllByText(eventReminder.body)).toHaveLength(4);
    expect(screen.getByText("Training reminder")).toBeVisible();
    expect(screen.queryByText(spanishReminder.title)).not.toBeInTheDocument();
  });

  it.each([
    { lang: "es", storedLang: "en", stored: eventPosted, translated: spanishPosted },
    { lang: "es", storedLang: "en", stored: eventReminder, translated: spanishReminder },
    { lang: "en", storedLang: "es", stored: spanishPosted, translated: eventPosted },
    { lang: "en", storedLang: "es", stored: spanishReminder, translated: eventReminder },
  ])("shows $stored.copy_key in $lang after a language switch", ({ lang, storedLang, stored, translated }) => {
    const open = vi.fn();
    const { rerender } = render(dialog(storedLang, [stored], open));
    expect(screen.getByText(stored.title)).toBeVisible();
    rerender(dialog(lang, [stored], open));

    const eventLink = screen.getByRole("button", { name: new RegExp(translated.title) });
    expect(eventLink).toHaveTextContent(translated.body);
    fireEvent.click(eventLink);
    expect(open).toHaveBeenCalledExactlyOnceWith({ view: "events", path: "/m/events" }, stored);
  });

  it("shows Spanish in Search and finds the notice by either title", () => {
    const onOpenResult = vi.fn();
    render(
      <LanguageProvider lang="es">
        <SearchView data={{ notifications: [eventReminder] }} onOpenResult={onOpenResult} />
      </LanguageProvider>,
    );
    const search = screen.getByRole("searchbox");
    fireEvent.change(search, { target: { value: eventReminder.title } });
    expect(screen.getByRole("button", { name: /Reunión próxima/ })).toHaveTextContent(spanishReminder.body);
    fireEvent.change(search, { target: { value: spanishReminder.title } });
    fireEvent.click(screen.getByRole("button", { name: /Reunión próxima/ }));
    expect(onOpenResult).toHaveBeenCalledExactlyOnceWith({ notifications: true });
  });
});
