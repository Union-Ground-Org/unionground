import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NotificationsDialog } from "../src/components/Dialogs.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { notificationPresentation } from "../src/lib/notificationBody.js";
import { SearchView } from "../src/views/SearchView.jsx";

const bidNoticeId = "b1d0b000-0000-4000-8000-000000000000";
const receiptCode = "012a34bc";
const notices = [
  {
    key: "bid.results.posted", kind: "general",
    en: ["Bid results posted", "Open the round to see the results."],
    es: ["Resultados de las pujas publicados", "Abre la ronda para ver los resultados."],
  },
  {
    key: "bid.results.corrected", kind: "general",
    en: ["Your bid award was corrected", "Open the round to see the updated result."],
    es: ["Se corrigió tu adjudicación", "Abre la ronda para ver el resultado actualizado."],
  },
  {
    key: "task.template.created", kind: "tasks",
    en: ["A specialized task was created", "Open Tasks to review the new work."],
    es: ["Se creó una tarea especializada", "Abre Tareas para revisar el nuevo trabajo."],
  },
  {
    key: "task.template.flow_changed", kind: "tasks",
    en: ["A task workflow changed", "Open Tasks to review the current step."],
    es: ["Cambió el flujo de una tarea", "Abre Tareas para revisar el paso actual."],
  },
  {
    key: "automation.routed", kind: "general",
    en: ["An automation needs your attention", "A follow-up task was created for work you are responsible for. Open Tasks to review it."],
    es: ["Una automatización necesita tu atención", "Se creó una tarea de seguimiento para un trabajo a tu cargo. Abre Tareas para revisarla."],
  },
  {
    key: "workload.receipt", kind: "workload",
    en: ["Workload log received", `Your workload log receipt is #${receiptCode}. Keep this code for your records.`],
    es: ["Registro de carga recibido", `Tu comprobante de carga de trabajo es #${receiptCode}. Guarda este código.`],
  },
];

function storedNotice(fixture, lang) {
  const { key, kind, [lang]: [title, body] } = fixture;
  const workload = kind === "workload";
  return {
    id: key.startsWith("bid.") ? bidNoticeId : key,
    kind,
    copy_key: workload ? null : key,
    ...(workload ? { workload_event: "receipt", workload_receipt_code: receiptCode } : {}),
    title, body, read_at: null,
  };
}

function dialog(lang, row, open) {
  return (
    <LanguageProvider lang={lang}>
      <NotificationsDialog notifications={[row]} onOpenDestination={open} onReadAll={vi.fn()} onClose={vi.fn()} />
    </LanguageProvider>
  );
}

describe("website bid, task template, workload and automation notice language", () => {
  it.each(notices)("shows $key in either language and keeps its destination", (fixture) => {
    const english = storedNotice(fixture, "en");
    const spanish = storedNotice(fixture, "es");
    const open = vi.fn();
    const { rerender } = render(dialog("es", english, open));
    const notice = within(screen.getByText(spanish.title).closest("article"));
    expect(notice.getByText(spanish.body)).toBeVisible();
    if (english.id === bidNoticeId) {
      fireEvent.click(notice.getByRole("button", { name: (label) => label.includes(spanish.title) }));
      expect(open).toHaveBeenCalledExactlyOnceWith({
        view: "settings", path: `/m/settings/profile?bidNotice=${bidNoticeId}`,
      }, english);
    } else {
      expect(notice.queryByRole("button")).not.toBeInTheDocument();
    }
    rerender(dialog("en", spanish, open));
    expect(within(screen.getByText(english.title).closest("article")).getByText(english.body)).toBeVisible();
  });

  it.each(notices)("finds $key in Search under the stored and displayed titles", (fixture) => {
    const english = storedNotice(fixture, "en");
    const [spanishTitle, spanishBody] = fixture.es;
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

  it.each(notices)("keeps $key when key, kind, title or body differs", (fixture) => {
    const row = storedNotice(fixture, "en");
    for (const other of [
      { ...row, copy_key: "workflow.reminder.task" },
      { ...row, kind: "appointments" },
      { ...row, title: `${row.title} now` },
      { ...row, body: row.body.replace(/\.$/, " now.") },
      { ...row, body: fixture.es[1] },
    ]) {
      expect(notificationPresentation(other, { lang: "es" })).toEqual({ title: other.title, body: other.body });
    }
  });

  it("requires the receipt event, a valid code and a matching stored code", () => {
    const row = storedNotice(notices.at(-1), "en");
    for (const other of [
      { ...row, workload_event: "reminder" },
      { ...row, workload_receipt_code: undefined },
      { ...row, workload_receipt_code: "012a34bd" },
      { ...row, workload_receipt_code: "012A34BC", body: row.body.replace(receiptCode, "012A34BC") },
    ]) {
      expect(notificationPresentation(other, { lang: "es" })).toEqual({ title: other.title, body: other.body });
    }
  });
});
