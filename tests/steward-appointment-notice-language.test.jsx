import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NotificationsDialog } from "../src/components/Dialogs.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { notificationPresentation } from "../src/lib/notificationBody.js";
import { SearchView } from "../src/views/SearchView.jsx";

const name = "Ana $& {value} cancelled a one-on-one";
const booking = {
  key: "appointment.booked.steward",
  en: [`${name} booked time with you`, "Open your Committee desk to see your schedule."],
  es: [`${name} reservó tiempo contigo`, "Abre el Escritorio del comité para ver tu agenda."],
};
const cancellation = {
  key: "appointment.cancelled.steward",
  en: [`${name} cancelled a one-on-one`, "Open your Committee desk to see your updated schedule."],
  es: [`${name} canceló una reunión individual`, "Abre el Escritorio del comité para ver tu agenda actualizada."],
};
const rescheduling = {
  key: "appointment.rescheduled.steward",
  en: [`${name} rescheduled a one-on-one`, "Open your Committee desk to see the new time."],
  es: [`${name} reprogramó una reunión individual`, "Abre el Escritorio del comité para ver el nuevo horario."],
};
const newSteward = {
  key: "appointment.reassigned.new_steward",
  en: ["A one-on-one was assigned to you", "Open One-on-ones to review your current schedule."],
  es: ["Se te asignó una reunión individual", "Abre Reuniones individuales para revisar tu agenda actual."],
};
const previousSteward = {
  key: "appointment.reassigned.previous_steward",
  en: ["A one-on-one moved off your schedule", "Open One-on-ones to review your current schedule."],
  es: ["Una reunión individual salió de tu agenda", "Abre Reuniones individuales para revisar tu agenda actual."],
};
const notices = [booking, cancellation, rescheduling, newSteward, previousSteward];

function storedNotice(key, [title, body]) {
  return { id: key, copy_key: key, kind: "appointments", title, body, read_at: null };
}

function dialog(lang, row) {
  return (
    <LanguageProvider lang={lang}>
      <NotificationsDialog notifications={[row]} onOpenDestination={vi.fn()} onReadAll={vi.fn()} onClose={vi.fn()} />
    </LanguageProvider>
  );
}

describe("steward appointment notice language on the website", () => {
  it.each(notices)("shows $key in either language as a plain notice", ({ key, en, es }) => {
    const english = storedNotice(key, en);
    const spanish = storedNotice(key, es);
    const { rerender } = render(dialog("es", english));
    const notice = within(screen.getByText(spanish.title).closest("article"));
    expect(notice.getByText(spanish.body)).toBeVisible();
    expect(notice.queryByRole("button")).not.toBeInTheDocument();
    rerender(dialog("en", spanish));
    expect(within(screen.getByText(english.title).closest("article")).getByText(english.body)).toBeVisible();
  });

  it.each(notices)("finds $key under either title in Search", ({ key, en, es }) => {
    const [spanishTitle, spanishBody] = es;
    render(
      <LanguageProvider lang="es">
        <SearchView data={{ notifications: [storedNotice(key, en)] }} onOpenResult={vi.fn()} />
      </LanguageProvider>,
    );
    for (const title of [en[0], spanishTitle]) {
      fireEvent.change(screen.getByRole("searchbox"), { target: { value: title } });
      expect(screen.getByRole("button", { name: (label) => label.includes(spanishTitle) })).toHaveTextContent(spanishBody);
    }
  });

  it("localizes copy replaced in a coalescing window whose first booking key was kept", () => {
    const row = storedNotice(booking.key, cancellation.en);
    const { rerender } = render(dialog("es", row));
    expect(screen.getByText(cancellation.es[0])).toBeVisible();
    expect(screen.getByText(cancellation.es[1])).toBeVisible();
    rerender(dialog("en", storedNotice(cancellation.key, rescheduling.es)));
    expect(screen.getByText(rescheduling.en[0])).toBeVisible();
    expect(screen.getByText(rescheduling.en[1])).toBeVisible();
  });

  it.each(notices)("keeps $key as stored when delivery metadata or fixed wording differs", ({ key, en, es }) => {
    const row = storedNotice(key, en);
    for (const other of [
      { ...row, copy_key: null },
      { ...row, copy_key: "appointment.booked" },
      { ...row, kind: "general" },
      { ...row, title: `${row.title} today` },
      { ...row, body: row.body.replace(/^Open/, "Check") },
      { ...row, body: es[1] },
    ]) {
      expect(notificationPresentation(other, { lang: "es" })).toEqual({ title: other.title, body: other.body });
    }
  });

  it.each([
    storedNotice(booking.key, ["  booked time with you", booking.en[1]]),
    storedNotice(booking.key, [cancellation.en[0], rescheduling.en[1]]),
    storedNotice(booking.key, newSteward.en),
    storedNotice(newSteward.key, previousSteward.en),
  ])("leaves an invalid appointment title and body pair as stored ($title)", (row) => {
    expect(notificationPresentation(row, { lang: "es" })).toEqual({ title: row.title, body: row.body });
  });
});
