import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NotificationsDialog } from "../src/components/Dialogs.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { notificationPresentation } from "../src/lib/notificationBody.js";
import { SearchView } from "../src/views/SearchView.jsx";

const fixedNotices = [
  {
    key: "casework.retaliation.member_steward_notified", kind: "cases",
    en: ["Your committee member has been notified", "A possible retaliation concern on your issue was sent to your committee member for review."],
    es: ["Se avisó a tu miembro del comité", "Se envió a tu miembro del comité una posible represalia en tu asunto para que la revise."],
  },
  {
    key: "casework.retaliation.staff_flagged", kind: "cases",
    en: ["A possible retaliation pattern was flagged", "Open Issue work to review the flagged issue and confirm or dismiss it."],
    es: ["Se señaló un posible patrón de represalia", "Abre Seguimiento de asuntos para revisar el asunto señalado y confirmarlo o descartarlo."],
  },
  {
    key: "casework.ulp.member_urgent", kind: "deadlines",
    en: ["Check your filing date now", "The date in the issue is an estimate and the actual deadline may be earlier."],
    es: ["Revisa ahora tu fecha de presentación", "La fecha en el asunto es una estimación y el plazo real puede vencer antes."],
  },
  {
    key: "casework.ulp.member_warning", kind: "deadlines",
    en: ["Check your filing date now", "The date in the issue is an estimate and the actual deadline may be earlier."],
    es: ["Revisa ahora tu fecha de presentación", "La fecha en el asunto es una estimación y el plazo real puede vencer antes."],
  },
  {
    key: "casework.ulp.staff_urgent", kind: "deadlines",
    en: ["An unfair labor practice filing deadline is days away", "Open Issue work now to decide on a charge for the flagged issue."],
    es: ["Faltan pocos días para presentar un cargo por práctica laboral injusta", "Abre ahora Seguimiento de asuntos para decidir sobre un cargo en el asunto señalado."],
  },
  {
    key: "casework.ulp.staff_warning", kind: "deadlines",
    en: ["An unfair labor practice filing window is closing", "Open Issue work to review the flagged issue before the filing deadline."],
    es: ["Se está cerrando un plazo para presentar un cargo por práctica laboral injusta", "Abre Seguimiento de asuntos para revisar el asunto señalado antes de la fecha límite."],
  },
  {
    key: "casework.escalation.critical", kind: "deadlines",
    en: ["An issue deadline is close", "An issue deadline you coordinate is due soon. Open Issue work to review it."],
    es: ["El plazo de un asunto está cerca", "Un plazo de un asunto que coordinas vence pronto. Abre Seguimiento de asuntos para revisarlo."],
  },
  {
    key: "casework.escalation.overdue", kind: "deadlines",
    en: ["An issue deadline is overdue", "An issue deadline you coordinate has passed. Open Issue work to review it."],
    es: ["El plazo de un asunto está vencido", "Venció un plazo de un asunto que coordinas. Abre Seguimiento de asuntos para revisarlo."],
  },
  {
    key: "casework.reminder.due", kind: "cases",
    en: ["An issue work reminder is due", "Open Issue work to review your reminders."],
    es: ["Tienes un recordatorio pendiente sobre tus asuntos", "Abre Seguimiento de asuntos para revisar tus recordatorios."],
  },
];

const meeting = {
  key: "institutional.minutes.pre_event", kind: "events",
  en: ["Meeting materials are ready", "{record} for {event} is ready to review before the meeting."],
  es: ["Los materiales de la reunión están listos", "{record} para {event} está listo para revisar antes de la reunión."],
};

function notice({ key, kind }, [title, body]) {
  return { id: key, kind, copy_key: key, title, body, created_at: "2026-12-03T15:00:00Z", read_at: null };
}

function meetingNotice(lang, record, event) {
  const [title, template] = meeting[lang];
  return notice(meeting, [title, template.replace(/\{record\}|\{event\}/g, (slot) => slot === "{record}" ? record : event)]);
}

function dialog(lang, row) {
  return (
    <LanguageProvider lang={lang}>
      <NotificationsDialog notifications={[row]} onReadAll={vi.fn()} onClose={vi.fn()} />
    </LanguageProvider>
  );
}

describe("scheduled notice language on the website", () => {
  it.each(fixedNotices)("switches the stored $key notice between English and Spanish", (copy) => {
    const en = notice(copy, copy.en);
    const es = notice(copy, copy.es);
    const { rerender } = render(dialog("es", en));
    expect(screen.getByText(es.title)).toBeVisible();
    expect(screen.getByText(es.body)).toBeVisible();

    rerender(dialog("en", es));
    expect(screen.getByText(en.title)).toBeVisible();
    expect(screen.getByText(en.body)).toBeVisible();
  });

  // #16888: the stored date can be too late, so a notice already sent no longer
  // says the deadline is still ahead, in either language.
  it.each([
    ["casework.ulp.member_warning", "A legal filing deadline on your case is approaching", "Open your case to see the date, and talk with your steward before it passes."],
    ["casework.ulp.member_warning", "Se acerca un plazo legal de presentación en tu caso", "Abre tu caso para ver la fecha y habla con tu representante antes de que venza."],
    ["casework.ulp.member_urgent", "A legal filing deadline on your case is days away", "Contact your steward now. Open your case to see the date."],
    ["casework.ulp.member_urgent", "Faltan pocos días para un plazo legal en tu caso", "Comunícate con tu representante ahora. Abre tu caso para ver la fecha."],
  ])("shows a stored %s notice with the new words (%s)", (key, title, body) => {
    const words = fixedNotices.find((copy) => copy.key === key);
    for (const lang of ["en", "es"]) {
      expect(notificationPresentation(notice(words, [title, body]), { lang })).toEqual({ title: words[lang][0], body: words[lang][1] });
    }
    for (const row of [{ ...notice(words, [title, body]), kind: "general" }, notice(words, [title, `${body} Today.`])]) {
      expect(notificationPresentation(row, { lang: "es" })).toEqual({ title: row.title, body: row.body });
    }
  });

  it("keeps near matches to fixed notices as stored", () => {
    for (const copy of fixedNotices) {
      const en = notice(copy, copy.en);
      for (const row of [
        { ...en, title: en.title + " today" },
        { ...en, body: en.body.replace(/\.$/u, " today.") },
        { ...en, body: copy.es[1] },
        { ...en, copy_key: null },
        { ...en, kind: "general" },
      ]) {
        expect(notificationPresentation(row, { lang: "es" })).toEqual({ title: row.title, body: row.body });
      }
    }
  });

  it("localizes the meeting notice without rewriting either stored title", () => {
    const record = "Minutes $& {event}";
    const event = "Reunión $$ {record}";
    const en = meetingNotice("en", record, event);
    const es = meetingNotice("es", record, event);
    const { rerender } = render(dialog("es", en));
    expect(screen.getByText(es.title)).toBeVisible();
    expect(screen.getByText(es.body)).toBeVisible();
    rerender(dialog("en", es));
    expect(screen.getByText(en.title)).toBeVisible();
    expect(screen.getByText(en.body)).toBeVisible();

    const exact = meetingNotice("es", "  Minutas $&  ", "Reunión\n12 ");
    expect(notificationPresentation(meetingNotice("en", "  Minutas $&  ", "Reunión\n12 "), { lang: "es" }))
      .toEqual({ title: exact.title, body: exact.body });
  });

  it.each([["en", "es", "for"], ["es", "en", "para"]])("keeps ambiguous or unmatched meeting copy in %s", (from, to, separator) => {
    const row = meetingNotice(from, "Notes", "Staff");
    for (const other of [
      meetingNotice(from, `Notes ${separator}`, "Staff"),
      meetingNotice(from, `Notes ${separator} Planning`, "Staff"),
      meetingNotice(from, " ", "Staff"),
      meetingNotice(from, "Notes", " "),
      { ...row, title: row.title + " today" },
      { ...row, body: row.body.replace(/\.$/u, " today.") },
      { ...row, body: row.body.replace(` ${separator} `, " / ") },
      { ...row, kind: "general" },
      { ...row, copy_key: null },
    ]) {
      expect(notificationPresentation(other, { lang: to })).toEqual({ title: other.title, body: other.body });
    }
  });

  it("finds meeting materials by the stored and displayed titles in Search", () => {
    const en = meetingNotice("en", "Minutes", "Planning");
    const es = meetingNotice("es", "Minutes", "Planning");
    const onOpenResult = vi.fn();
    render(
      <LanguageProvider lang="es">
        <SearchView data={{ notifications: [en] }} onOpenResult={onOpenResult} />
      </LanguageProvider>,
    );
    const search = screen.getByRole("searchbox");
    const name = new RegExp(es.title);
    fireEvent.change(search, { target: { value: en.title } });
    expect(screen.getByRole("button", { name })).toHaveTextContent(es.body);
    fireEvent.change(search, { target: { value: es.title } });
    fireEvent.click(screen.getByRole("button", { name }));
    expect(onOpenResult).toHaveBeenCalledExactlyOnceWith({ notifications: true });
  });
});
