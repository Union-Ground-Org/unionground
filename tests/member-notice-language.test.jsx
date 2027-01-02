import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NotificationsDialog } from "../src/components/Dialogs.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { notificationPresentation } from "../src/lib/notificationBody.js";
import { SearchView } from "../src/views/SearchView.jsx";

const templates = [
  {
    key: "support.accommodation.updated", kind: "general",
    organizationId: "22222222-2222-4222-8222-222222222222",
    destination: { view: "memberSupport", path: "/m/support/accommodations" },
    en: ["Your request in Worker support has an update", "Open Worker support to see where it stands."],
    es: ["Tu solicitud en Apoyo para trabajadores tiene novedades", "Abre Apoyo para trabajadores para ver en qué punto está."],
  },
  {
    key: "event.rescheduled", kind: "events",
    en: ["A meeting was rescheduled", "A meeting you RSVPed to changed its time. Open Meetings for the new details."],
    es: ["Se reprogramó una reunión", "Una reunión a la que confirmaste asistencia cambió de horario. Abre Reuniones para ver los nuevos detalles."],
  },
  {
    key: "event.cancelled", kind: "events",
    en: ["A meeting you signed up for was cancelled", "Open Meetings to see which one and why."],
    es: ["Se canceló una reunión a la que te inscribiste", "Abre Reuniones para ver cuál y por qué."],
  },
  {
    key: "event.restored", kind: "events",
    en: ["A cancelled meeting is back on", "Open Meetings to see the details again."],
    es: ["Una reunión cancelada se reactivó", "Abre Reuniones para ver los detalles otra vez."],
  },
  {
    key: "appointment.booked", kind: "appointments",
    en: ["One-on-one confirmed", "Your one-on-one is booked. Open One-on-ones for the details."],
    es: ["Reunión individual confirmada", "Tu reunión individual quedó reservada. Abre Reuniones individuales para ver los detalles."],
  },
  {
    key: "appointment.cancelled", kind: "appointments",
    en: ["A one-on-one was cancelled", "Open One-on-ones to see your updated schedule."],
    es: ["Se canceló una reunión individual", "Abre Reuniones individuales para ver tu agenda actualizada."],
  },
  {
    key: "appointment.rescheduled", kind: "appointments",
    en: ["A one-on-one was rescheduled", "Open One-on-ones to see the new time."],
    es: ["Se reprogramó una reunión individual", "Abre Reuniones individuales para ver el nuevo horario."],
  },
  {
    key: "appointment.reassigned.member", kind: "appointments",
    en: ["Your one-on-one assignment changed", "Open One-on-ones to review the current details."],
    es: ["Cambió la asignación de tu reunión individual", "Abre Reuniones individuales para revisar los detalles actuales."],
  },
  {
    key: "case.reopened", kind: "cases",
    en: ["Your issue was reopened", "A practice resolution was undone. Open Issues to see its current status."],
    es: ["Tu asunto se reabrió", "Se deshizo una resolución de práctica. Abre Asuntos para ver su estado actual."],
  },
];

function noticeRow({ key, kind, organizationId }, [title, body]) {
  return { id: key, kind, organization_id: organizationId, copy_key: key, title, body, created_at: "2026-12-03T15:00:00Z", read_at: null };
}

function dialog(lang, row, onOpenDestination) {
  return (
    <LanguageProvider lang={lang}>
      <NotificationsDialog organizationId={row.organization_id} notifications={[row]} onOpenDestination={onOpenDestination} onReadAll={vi.fn()} onClose={vi.fn()} />
    </LanguageProvider>
  );
}

describe("website member notice language", () => {
  it.each(templates)("renders $key in the reader’s language and keeps its destination", (copy) => {
    const en = noticeRow(copy, copy.en);
    const es = noticeRow(copy, copy.es);
    const onOpen = vi.fn();
    const { rerender } = render(dialog("en", en, onOpen));
    expect(screen.getByText(en.title)).toBeVisible();
    expect(screen.getByText(en.body)).toBeVisible();

    rerender(dialog("es", en, onOpen));
    const article = within(screen.getByText(es.title).closest("article"));
    expect(article.getByText(es.body)).toBeVisible();
    fireEvent.click(article.getByRole("button"));
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(copy.destination ?? { view: copy.kind, path: `/m/${copy.kind}` }, en);

    rerender(dialog("en", es, onOpen));
    expect(screen.getByText(en.title)).toBeVisible();
    expect(screen.getByText(en.body)).toBeVisible();
  });

  it("keeps authored and unmatched copy as stored", () => {
    for (const copy of templates) {
      const en = noticeRow(copy, copy.en);
      const rows = [
        { ...en, kind: copy.kind === "general" ? "cases" : "general" },
        { ...en, copy_key: null },
        { ...en, copy_key: "other.notice" },
        { ...en, title: en.title + " in your campaign" },
        { ...en, body: en.body + " Ask your campaign for help." },
        { ...en, body: copy.es[1] },
      ];
      for (const row of rows) {
        expect(notificationPresentation(row, { lang: "es" })).toEqual({ title: row.title, body: row.body });
      }
    }
  });

  it("finds each notice by its stored and displayed titles in Search", () => {
    const onOpenResult = vi.fn();
    const notifications = templates.map((copy) => noticeRow(copy, copy.en));
    render(
      <LanguageProvider lang="es">
        <SearchView data={{ notifications }} onOpenResult={onOpenResult} />
      </LanguageProvider>,
    );
    const search = screen.getByRole("searchbox");
    for (const { en, es } of templates) {
      const name = new RegExp(es[0]);
      fireEvent.change(search, { target: { value: en[0] } });
      expect(screen.getByRole("button", { name })).toHaveTextContent(es[1]);
      fireEvent.change(search, { target: { value: es[0] } });
      fireEvent.click(screen.getAllByRole("button", { name })[0]);
    }
    expect(onOpenResult).toHaveBeenCalledTimes(templates.length);
    expect(onOpenResult).toHaveBeenLastCalledWith({ notifications: true });
  });
});
