import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { CasesView } from "../src/views/CasesView.jsx";

// #15912: when the deadlines of case steps were not read, My cases said "No
// deadline yet" of a case without a date of its own, and showed another case's
// date as if it were the first one. A deadline could pass unseen.
const memberCase = (fields) => ({
  id: "case-1", reference: "GR-1", title: "Schedule grievance", type: "Grievance", status: "active", step: "Step 1",
  deadline: "Not set", deadlineValue: "", overdue: false, updates: [], files: [], ...fields,
});
const undated = memberCase({ stepDeadlinesUnread: true });
const dated = memberCase({ id: "case-2", reference: "GR-2", title: "Pay grievance", deadline: "Jan 15, 2099", deadlineValue: "2099-01-15", stepDeadlinesUnread: true });
const closed = memberCase({ id: "case-3", reference: "GR-3", title: "Closed grievance", status: "resolved" });
afterEach(cleanup);

const WORDS = {
  en: { unread: "Deadlines could not be loaded", none: "No deadline yet", failed: "The deadlines of your issue steps could not be loaded. An issue may be due sooner than shown here.", again: "Try again", date: "Jan 15, 2099" },
  es: { unread: "No se pudieron cargar los plazos", none: "Aún sin plazo", failed: "No se pudieron cargar los plazos de los pasos de tus asuntos. Un asunto puede vencer antes de lo que se muestra aquí.", again: "Reintentar", date: "15 ene 2099" },
};
it.each(["en", "es"].flatMap((lang) => [false, true].map((desktop) => [lang, desktop])))(
  "never calls an unread deadline no deadline, and reads it again (%s, desktop %s)", async (lang, desktop) => {
  const said = WORDS[lang];
  const retrySnapshot = vi.fn().mockResolvedValue(true);
  const page = (cases) => <LanguageProvider lang={lang}><CasesView desktop={desktop} retrySnapshot={retrySnapshot} data={{ member: { id: "m1", chapterId: "c1" }, cases }} /></LanguageProvider>;
  const view = render(page([undated, dated, closed]));
  const row = (title) => screen.getByRole("article", { name: title }).querySelector(".fern-case__deadline").textContent;
  expect(row("Schedule grievance")).toBe(said.unread);
  expect(row("Pay grievance")).toContain(said.date);
  expect(view.container.textContent).not.toContain(said.none);
  expect(screen.getByRole("alert").textContent).toBe(said.failed);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: said.again })); });
  expect(retrySnapshot).toHaveBeenCalledExactlyOnceWith("table:casework_deadlines");
  // Read: now it is known that there is none.
  view.rerender(page([{ ...undated, stepDeadlinesUnread: undefined }, { ...dated, stepDeadlinesUnread: undefined }, closed]));
  expect(row("Schedule grievance")).toBe(said.none);
  expect(screen.queryByRole("alert")).toBeNull();
  // A closed case has no deadline to miss.
  view.rerender(page([closed]));
  expect(screen.queryByRole("alert")).toBeNull();
});
