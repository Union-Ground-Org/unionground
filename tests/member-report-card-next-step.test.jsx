import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MemberReportCard } from "../src/features/analytics/ui/MemberReportCard.jsx";
import { analyticsScoreBand } from "../src/features/analytics/parity.js";

const copies = {
  en: { title: "Participation report card", parts: ["Participation", "Profile readiness", "Follow-through"],
    next: "Next step: Take part in a campaign activity, such as voting or signing up for a meeting.",
    bands: /^(Critical|Concerning|Moderate|Healthy|Excellent|Not ready)$/u },
  es: { title: "Reporte de participación", parts: ["Participación", "Preparación del perfil", "Seguimiento"],
    next: "Próximo paso: participa en una actividad de la campaña, como votar o inscribirte en una reunión.",
    bands: /^(Crítico|Preocupante|Moderado|Saludable|Excelente|No listo)$/u },
};

describe.each(["en", "es"])("the member's own report in %s", (lang) => {
  const copy = copies[lang];
  it.each([0, 43, 100])("keeps the supplied score %s and its parts, with a next step and no band word", (overall) => {
    const value = { overall, participation: 10, profileReadiness: 100, followThrough: 20, signals: [] };
    render(<MemberReportCard value={value} lang={lang} />);
    const card = screen.getByRole("region", { name: copy.title });
    expect(within(card).queryByText(copy.bands)).not.toBeInTheDocument();
    expect(within(card).getByText(copy.next)).toBeVisible();
    expect(within(card).getByText(lang === "es" ? "General" : "Overall").parentElement).toHaveTextContent(String(overall));
    copy.parts.forEach((part, index) => {
      expect(within(card).getByText(part).parentElement).toHaveTextContent(String([10, 100, 20][index]));
    });
    expect(value).toEqual({ overall, participation: 10, profileReadiness: 100, followThrough: 20, signals: [] });
  });
  it("does not present a next step or band as a replacement for a failed report", () => {
    render(<MemberReportCard value={null} unavailable lang={lang} />);
    expect(screen.getByRole("alert")).toBeVisible();
    expect(screen.queryByText(copy.next)).not.toBeInTheDocument();
    expect(screen.queryByText(copy.bands)).not.toBeInTheDocument();
  });
  it("does not label an empty report as a poor score", () => {
    render(<MemberReportCard value={{ overall: null }} lang={lang} />);
    expect(screen.queryByText(copy.bands)).not.toBeInTheDocument();
    expect(screen.queryByText(copy.next)).not.toBeInTheDocument();
  });
});

it("retains the staff score bands and organization thresholds", () => {
  expect(analyticsScoreBand(43)).toBe("concerning");
  expect(analyticsScoreBand(43, { criticalMax: 20, concerningMax: 40, moderateMax: 60, healthyMax: 80 })).toBe("moderate");
});
