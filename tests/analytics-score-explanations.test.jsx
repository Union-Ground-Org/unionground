import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AnalyticsExplorerPanel, OrganizationHealthPanel } from "../src/features/analytics/ui/AnalyticsParityPanels.jsx";
import { MemberReportCard } from "../src/features/analytics/ui/MemberReportCard.jsx";

const base = { id: "member:chapter", name: "Morgan Lake", chapterId: "chapter", chapterName: "Harbor Chapter", participationScore: 0, profileReadiness: 100, followThrough: 0, overallScore: 33, attention: "support", scoreHidden: false, activeCases: 0, overdueCases: 0 };
const localized = {
  en: { readiness: "The staff score averages participation, profile readiness and follow-through. Profile readiness adds 50 points for a name of at least two characters and 50 for an active campaign participation.", difference: "With no counted activity, this staff score can still include readiness points. The worker’s own report requires recorded participation and completion of any required quarterly survey.", urgent: "Urgent — overdue issue deadline (score sharing off).", personal: "When you share your score, a staff report can show profile readiness points before your own report is ready.", support: "Support means no counted participation in the past 180 days." },
  es: { readiness: "La puntuación del personal promedia participación, preparación del perfil y seguimiento. La preparación del perfil suma 50 puntos por un nombre de al menos dos caracteres y 50 por figurar como trabajador activo de una campaña.", difference: "Sin actividad contabilizada, esta puntuación del personal aún puede incluir puntos de preparación. El reporte del trabajador requiere participación registrada y completar cualquier encuesta trimestral obligatoria.", urgent: "Urgente — plazo de asunto vencido (puntuación no compartida).", personal: "Cuando compartes tu puntuación, un reporte del personal puede mostrar puntos de preparación del perfil antes de que tu propio reporte esté listo.", support: "Apoyo significa que no se contabilizó participación en los últimos 180 días." },
};
function workspace(member) { return { state: "ready", members: [member], chapters: [{ chapterId: "chapter", chapterName: "Harbor Chapter", members: [member], health: { protected: true } }] }; }

describe.each(["en", "es"])("score explanations in %s", (lang) => {
  const copy = localized[lang];
  describe.each([AnalyticsExplorerPanel, OrganizationHealthPanel])("staff panel %s", (Panel) => {
    it("explains 33 and Support without changing the displayed score", () => {
      render(<Panel workspace={workspace(base)} lang={lang} />);
      fireEvent.click(screen.getByRole("button", { name: /Morgan Lake/ }));
      const detail = screen.getAllByRole("heading", { name: "Morgan Lake" })[0].closest("article");
      expect(within(detail).getByText(copy.readiness)).toBeVisible();
      expect(within(detail).getByText(copy.difference)).toBeVisible();
      expect(within(detail).getByText(copy.support)).toBeVisible();
      expect(within(detail).getByText("33")).toBeVisible();
    });
    it("names the overdue-case cause while keeping shared scores hidden", () => {
      const member = { ...base, scoreHidden: true, overallScore: null, participationScore: null, profileReadiness: null, followThrough: null, attention: "urgent", activeCases: 1, overdueCases: 1 };
      render(<Panel workspace={workspace(member)} lang={lang} />);
      expect(screen.getByText(copy.urgent)).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: /Morgan Lake/ }));
      const detail = screen.getByRole("heading", { name: "Morgan Lake" }).closest("article");
      expect(detail).toHaveTextContent(copy.urgent);
      expect(within(detail).queryByText(copy.readiness)).not.toBeInTheDocument();
      expect(within(detail).queryByText("33")).not.toBeInTheDocument();
    });
    it("does not suggest hidden readiness or an overdue case for a hidden score without one", () => {
      const member = { ...base, scoreHidden: true, overallScore: null, participationScore: null, profileReadiness: null, followThrough: null, attention: null };
      render(<Panel workspace={workspace(member)} lang={lang} />);
      fireEvent.click(screen.getByRole("button", { name: /Morgan Lake/ }));
      expect(screen.queryByText(copy.urgent)).not.toBeInTheDocument();
      expect(screen.queryByText(copy.readiness)).not.toBeInTheDocument();
      expect(screen.queryByText(copy.difference)).not.toBeInTheDocument();
    });
  });
  it("explains why a staff report may show readiness while the personal report is empty", () => {
    render(<MemberReportCard value={{ overall: null, signals: [] }} lang={lang} />);
    expect(screen.getByText(copy.personal)).toBeVisible();
    expect(screen.queryByText("33")).not.toBeInTheDocument();
  });
  it("keeps a failed report separate from the empty-report explanation", () => {
    render(<MemberReportCard value={null} unavailable onRetry={async () => {}} lang={lang} />);
    expect(screen.getByRole("alert")).toHaveTextContent(lang === "es" ? "No se pudo cargar tu reporte de participación." : "Your participation report card could not be loaded.");
    expect(screen.getByRole("button", { name: lang === "es" ? "Intentar de nuevo" : "Try again" })).toBeEnabled();
    expect(screen.queryByText(copy.personal)).not.toBeInTheDocument();
    expect(screen.queryByText(lang === "es" ? "No listo" : "Not ready")).not.toBeInTheDocument();
  });
});

it("uses the English explanation when a report receives an unsupported language", () => {
  render(<MemberReportCard value={{ overall: null, signals: [] }} lang="fr" />);
  expect(screen.getByText(localized.en.personal)).toBeVisible();
});

it("keeps a ready personal score and its activity signals without the empty-report explanation", () => {
  render(<MemberReportCard value={{ overall: 63, participation: 20, profileReadiness: 100, followThrough: 70, signals: [{ label: "Days since last activity", value: 3 }, { label: "Protected activities", value: 2 }] }} />);
  expect(screen.getByText("63")).toBeVisible();
  expect(screen.getByText(/Days since your last recorded participation/)).toHaveTextContent("3");
  expect(screen.getByText(/Protected activities/)).toHaveTextContent("2");
  expect(screen.queryByText(localized.en.personal)).not.toBeInTheDocument();
});
