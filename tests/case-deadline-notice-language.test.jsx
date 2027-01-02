import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NotificationsDialog } from "../src/components/Dialogs.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { SearchView } from "../src/views/SearchView.jsx";

const approaching = {
  key: "deadline.case.days",
  en: ["Issue deadline approaching", "An issue deadline is 7 days away. Open Issues for the details."],
  es: ["Se acerca el plazo de un asunto", "El plazo de un asunto vence en 7 días. Abre Asuntos para ver los detalles."],
};

const assignedApproaching = {
  key: "deadline.staff.days",
  en: ["Assigned issue deadline approaching", "A deadline on an issue assigned to you is 30 days away. Open Issue work for the details."],
  es: ["Se acerca un plazo de un asunto asignado", "Un plazo de un asunto asignado a ti vence en 30 días. Abre Seguimiento de asuntos para ver los detalles."],
};

const copyPairs = [
  approaching,
  {
    key: "deadline.case.tomorrow",
    en: ["Issue deadline tomorrow", "An issue deadline is tomorrow. Open Issues for the details."],
    es: ["Mañana vence el plazo de un asunto", "El plazo de un asunto vence mañana. Abre Asuntos para ver los detalles."],
  },
  {
    key: "deadline.case.today",
    en: ["Issue deadline today", "An issue deadline is due today. Open Issues for the details."],
    es: ["Hoy vence el plazo de un asunto", "El plazo de un asunto vence hoy. Abre Asuntos para ver los detalles."],
  },
  assignedApproaching,
  {
    key: "deadline.staff.tomorrow",
    en: ["Assigned issue deadline tomorrow", "A deadline on an issue assigned to you is tomorrow. Open Issue work for the details."],
    es: ["Mañana vence el plazo de un asunto asignado a ti", "Un plazo de un asunto asignado a ti vence mañana. Abre Seguimiento de asuntos para ver los detalles."],
  },
  {
    key: "deadline.staff.today",
    en: ["Assigned issue deadline today", "A deadline on an issue assigned to you is due today. Open Issue work for the details."],
    es: ["Hoy vence el plazo de un asunto asignado a ti", "Un plazo de un asunto asignado a ti vence hoy. Abre Seguimiento de asuntos para ver los detalles."],
  },
  {
    key: "casework.deadline.reminder",
    en: ["An issue deadline reminder is due", "Open Issue work to review the deadline on your issue list."],
    es: ["Tienes un recordatorio sobre el plazo de un asunto", "Abre Seguimiento de asuntos para revisar el plazo en tu lista de asuntos."],
  },
];

function storedNotice(key, [title, body]) {
  return { id: key, kind: "deadlines", copy_key: key, title, body, created_at: "2026-12-02T09:00:00Z", read_at: null };
}

function dialog(lang, notifications, open = vi.fn()) {
  return (
    <LanguageProvider lang={lang}>
      <NotificationsDialog notifications={notifications} onOpenDestination={open}
        onReadAll={vi.fn()} onClose={vi.fn()} />
    </LanguageProvider>
  );
}

describe("web issue deadline notice language", () => {
  it.each(copyPairs)("switches $key between English and Spanish", ({ key, en, es }) => {
    const english = storedNotice(key, en);
    const spanish = storedNotice(key, es);
    const open = vi.fn();
    const { rerender } = render(dialog("en", [english], open));
    expect(screen.getByText(english.title)).toBeVisible();
    rerender(dialog("es", [english], open));

    const notice = within(screen.getByText(spanish.title).closest("article"));
    expect(notice.getByText(spanish.body)).toBeVisible();
    if (key.startsWith("deadline.case.")) {
      fireEvent.click(notice.getByRole("button"));
      expect(open).toHaveBeenCalledExactlyOnceWith({ view: "cases", path: "/m/cases" }, english);
    } else {
      expect(notice.queryByRole("button")).toBeNull();
    }

    rerender(dialog("en", [spanish], open));
    expect(screen.getByText(english.title)).toBeVisible();
    expect(screen.getByText(english.body)).toBeVisible();
  });

  it("preserves authored copy, out-of-range counts, and unmatched notices", () => {
    const member = storedNotice(approaching.key, approaching.en);
    const staff = storedNotice(assignedApproaching.key, assignedApproaching.en);
    const bodies = [
      member.body.replace("7 days", "an estimated seven days"),
      member.body.replace("7 days", "8 days"),
      staff.body.replace("30 days", "31 days"),
      `${member.body} Ask your steward for help.`,
    ];
    render(dialog("es", [
      { ...member, id: "authored-count", body: bodies[0] },
      { ...member, id: "outside-member-range", body: bodies[1] },
      { ...staff, id: "outside-staff-range", body: bodies[2] },
      { ...member, id: "authored-suffix", body: bodies[3] },
      { ...member, id: "other-kind", kind: "general" },
      { ...member, id: "other-key", copy_key: "deadline.staff.days" },
      { ...member, id: "other-title", title: "Meeting deadline" },
      { ...member, id: "unkeyed", copy_key: null },
      { ...member, id: "mixed-language", body: approaching.es[1] },
    ]));
    for (const body of bodies) expect(screen.getByText(body)).toBeVisible();
    expect(screen.getAllByText(member.body)).toHaveLength(4);
    expect(screen.getByText("Meeting deadline")).toBeVisible();
    expect(screen.queryByText(approaching.es[0])).not.toBeInTheDocument();
    expect(screen.queryByText(assignedApproaching.es[0])).not.toBeInTheDocument();
  });

  it("finds the same notice by either title and displays the stored day count in Spanish", () => {
    const english = storedNotice(approaching.key, approaching.en);
    const [spanishTitle, spanishBody] = approaching.es;
    const onOpenResult = vi.fn();
    render(
      <LanguageProvider lang="es">
        <SearchView data={{ notifications: [english] }} onOpenResult={onOpenResult} />
      </LanguageProvider>,
    );
    const search = screen.getByRole("searchbox");
    const resultName = new RegExp(spanishTitle);
    fireEvent.change(search, { target: { value: english.title } });
    expect(screen.getByRole("button", { name: resultName })).toHaveTextContent(spanishBody);
    fireEvent.change(search, { target: { value: spanishTitle } });
    fireEvent.click(screen.getByRole("button", { name: resultName }));
    expect(onOpenResult).toHaveBeenCalledExactlyOnceWith({ notifications: true });
  });
});
