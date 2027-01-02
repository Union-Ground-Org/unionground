import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { loadLanguage, t } from "../src/lib/i18n.js";
import { ProductHubView } from "../src/views/ProductHubView.jsx";

// #13905: the chapter desk still counts historical reports after the topic
// closes. Supply only rows already visible to this desk, not a simulated RLS rule.
const question = { id: "H4", title: "Schedule question", details: "When will the rota change?",
  category: "question", status: "new", created_at: "2026-12-08T12:00:00Z" };
const linked = { id: "H2", title: "Calendar display", details: "The calendar clips long titles.",
  category: "app_feedback", status: "in_progress", assigned_to: "steward", task_id: "task-H2",
  created_at: "2026-12-07T12:00:00Z" };

async function openDesk(lang, count, failure = null) {
  await loadLanguage(lang);
  const queries = [];
  const client = {
    rpc: vi.fn(async () => ({ data: "developers", error: null })),
    from: (table) => ({
      select: (columns, options) => ({
        eq: async (column, category) => {
          queries.push({ table, columns, options, column, category });
          if (category === "app_feedback" && failure) {
            const result = failure;
            failure = null;
            return result;
          }
          return { count: { question: 75, app_feedback: count }[category] ?? 0, error: null };
        },
      }),
    }),
  };
  const intake = count ? [question, linked] : [question];
  render(<LanguageProvider lang={lang}><ProductHubView
    data={{ member: { id: "steward", chapterId: "cedar" }, roles: ["steward"], product: { intake } }}
    institutionalClient={client} triageAccess
  /></LanguageProvider>);
  fireEvent.click(screen.getByRole("button", { name: t(lang, "hub.tab.voice") }));
  return { queries, client };
}

function expectReads(queries) {
  expect(queries).toEqual(["workplace_issue", "safety", "question", "app_feedback", "other"].map((category) => ({
    table: "member_intake_reports", columns: "id", options: { count: "exact", head: true }, column: "category", category,
  })));
}

async function tableRows(lang) {
  const button = await screen.findByRole("button", { name: lang === "es" ? "Ver como tabla" : "Show as a table" });
  fireEvent.click(button);
  const table = screen.getByRole("table", { name: lang === "es" ? "Reportes por tipo" : "Reports by type" });
  return Array.from(table.tBodies[0].rows, (row) => Array.from(row.cells, (cell) => cell.textContent.replace(/\s+%/gu, "%")));
}

it.each([
  ["en", 0, [["Question", "75", "100%", "100%"]]],
  ["en", 1, [["Question", "75", "100%", "100%"], ["App feedback", "Hidden: fewer than 25, to protect a small group."]]],
  ["es", 24, [["Pregunta", "75", "100%", "100%"], ["Comentarios sobre la app", "Oculto: menos de 25, para proteger a un grupo pequeño."]]],
  ["es", 25, [["Pregunta", "75", "75%", "75%"], ["Comentarios sobre la app", "25", "25%", "100%"]]],
  ["en", 201, [["App feedback", "201", "73%", "73%"], ["Question", "75", "27%", "100%"]]],
])("keeps chapter feedback independent of the loaded list and out of shares below 25 (%s, %i)", async (lang, count, expected) => {
  const { queries, client } = await openDesk(lang, count);
  expect(await tableRows(lang)).toEqual(expected);
  expectReads(queries);
  expect(client.rpc.mock.calls.map(([name]) => name)).toEqual(["get_app_feedback_destination"]);
  if (count) {
    const report = screen.getByText(linked.title).closest("article");
    expect(report).toHaveTextContent(lang === "es" ? "Comentarios sobre la app" : "App feedback");
    expect(report).toHaveTextContent(linked.details);
    expect(report).toHaveTextContent(lang === "es" ? "Tarea vinculada creada" : "Linked task created");
    expect(within(report).getByRole("button", { name: t(lang, "hub.intake.triage") })).toBeVisible();
    expect(report).not.toHaveTextContent("app_feedback");
  }
});

it.each([
  ["denied", { count: null, error: new Error("permission denied") }],
  ["missing", { count: null, error: null }],
])("withholds the entire chart for a %s feedback count and recovers all five counts on retry", async (_, failure) => {
  const { queries } = await openDesk("es", 201, failure);
  expect(await screen.findByText("No se pudo cargar este gráfico.")).toBeVisible();
  expect(screen.queryByRole("region", { name: "Reportes por tipo" })).toBeNull();
  expect(screen.getByText(linked.details)).toBeVisible();
  expectReads(queries);
  fireEvent.click(screen.getByRole("button", { name: "Intentar de nuevo" }));
  expect(await tableRows("es")).toEqual([
    ["Comentarios sobre la app", "201", "73%", "73%"], ["Pregunta", "75", "27%", "100%"],
  ]);
  expectReads(queries.slice(5));
});
