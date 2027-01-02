// BUG-UG-ANALYTICS-CHARTS-NAME-MEMBERS-BELOW-PRIVACY-FLOOR-20261111
// (#8206): a group of 25 or fewer
// members sees its named members with scores and labels. The Health tree and
// Explorer keep naming every member of a small organization, and the
// analytics text says so instead of promising that small groups stay hidden.
// A member who hid their Pulse score (#6774) is still named, without a score or
// the usual support label, and the text says so. A chapter's own aggregate
// score keeps its floor.
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  ANALYTICS_COHORT_FLOOR,
  composeAnalyticsWorkspace,
  createPreviewAnalyticsViewer,
} from "../src/features/analytics/index.js";
import { AnalyticsExplorerPanel, OrganizationHealthPanel } from "../src/features/analytics/ui/AnalyticsParityPanels.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { analyticsStrings as en } from "../src/lib/i18n/locales/en/analytics.js";
import { analyticsStrings as es } from "../src/lib/i18n/locales/es/analytics.js";

const ORG = "preview-analytics-org";
const PEOPLE = [
  ["Teo Ramos", 41, "watch"],
  ["Port Kinsey", 58, "support"],
  ["Lena Ortiz", 77, "steady"],
];

// An organization of three members in one chapter: far below the floor.
function smallOrganization() {
  return composeAnalyticsWorkspace({
    viewer: createPreviewAnalyticsViewer({ selectedHat: "admin", roles: ["admin"] }),
    workspace: {
      organizationId: ORG,
      generatedAt: "2026-11-12T12:00:00Z",
      privacyThreshold: ANALYTICS_COHORT_FLOOR,
      members: PEOPLE.map(([name, overallScore, attention], index) => ({
        organizationId: ORG,
        id: `member-${index}:chapter-small`,
        name,
        chapterId: "chapter-small",
        chapterName: "Harbor Chapter",
        overallScore,
        attention,
      })).concat({
        organizationId: ORG,
        id: "member-hidden:chapter-small",
        name: "Blair Hidden",
        chapterId: "chapter-small",
        chapterName: "Harbor Chapter",
        overallScore: 90,
        attention: "watch",
        scoreHidden: true,
      }),
      chapterHealth: [{
        organizationId: ORG,
        chapterId: "chapter-small",
        chapterName: "Harbor Chapter",
        memberCount: PEOPLE.length + 1,
        protected: true,
        score: null,
      }],
      datasets: [],
      layouts: [],
    },
  });
}

describe("organization analytics for a group of 25 or fewer members (#8206)", () => {
  it("keeps legacy component-only scores readable without deriving a hidden score", () => {
    const compose = scoreHidden => composeAnalyticsWorkspace({
      viewer: createPreviewAnalyticsViewer({ selectedHat: "admin", roles: ["admin"] }),
      workspace: { organizationId: ORG, privacyThreshold: 25,
        members: [{ organizationId: ORG, id: "legacy:chapter-small", name: "Legacy member", chapterId: "chapter-small", participationScore: 0, profileReadiness: 100, followThrough: 0, scoreHidden, attention: "urgent", overdueCases: 1 }],
        chapterHealth: [], datasets: [], layouts: [] },
    });
    expect(compose(false).members[0].overallScore).toBe(33);
    expect(compose(true).members[0]).toMatchObject({ overallScore: null, participationScore: null, profileReadiness: null, followThrough: null, attention: "urgent" });
  });
  it.each([false, true])("keeps an aggregate-only chapter in Health without opening named rows (protected=%s)", protectedCohort => {
    const workspace = composeAnalyticsWorkspace({
      viewer: createPreviewAnalyticsViewer({ selectedHat: "admin", roles: ["admin"] }),
      workspace: { organizationId: ORG, privacyThreshold: 25, members: [],
        chapterHealth: [{ organizationId: ORG, chapterId: "large", chapterName: "Large campaign", memberCount: protectedCohort ? 24 : 26, protected: protectedCohort, score: 70 }], datasets: [], layouts: [] },
    });
    expect(workspace.members).toHaveLength(0);
    expect(workspace.chapters).toHaveLength(1);
    expect(workspace.chapters[0].members).toHaveLength(0);
    render(<OrganizationHealthPanel workspace={workspace} lang="en" />);
    expect(screen.getByRole("heading", { name: "Large campaign" })).toBeVisible();
    expect(screen.queryByRole("listitem")).toBeNull();
    if (protectedCohort) {
      expect(workspace.chapters[0].health.memberCount).toBeNull();
      expect(screen.queryByText("24")).toBeNull();
      expect(screen.queryByText("0")).toBeNull();
    } else {
      expect(screen.getByText("26")).toBeVisible();
      expect(screen.getByText("Overall score: 70")).toBeVisible();
    }
  });
  it("keeps every named member, score and label in a three-member organization", () => {
    const workspace = smallOrganization();
    expect(workspace.state).toBe("ready");
    expect(workspace.members.map((member) => [member.name, member.overallScore, member.attention])).toEqual([...PEOPLE, ["Blair Hidden", null, null]]);
  });

  it("names each member with a score and a label in the Explorer", () => {
    render(<AnalyticsExplorerPanel workspace={smallOrganization()} />);
    const [, body] = screen.getAllByRole("rowgroup");
    const rows = within(body).getAllByRole("row");
    expect(rows).toHaveLength(PEOPLE.length + 1);
    expect(within(rows[0]).getByRole("button", { name: "Teo Ramos" })).toBeInTheDocument();
    expect(rows[0]).toHaveTextContent("41");
    expect(rows[0]).toHaveTextContent("Watch");
    expect(rows[1]).toHaveTextContent("Support");
    // A hidden score stays hidden: the member is named, with no score or label.
    expect(within(rows[3]).getByRole("button", { name: "Blair Hidden" })).toBeInTheDocument();
    expect(within(rows[3]).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["Blair Hidden", "Harbor Chapter", "—", "—"]);
    expect(screen.getByText("Covering committee members see their authorized workers by name. Campaign leads, Advisors, Admins and the campaign chair see named workers only in campaigns of 25 or fewer active workers, counted across the whole campaign. Scores and support labels show unless a worker has hidden their score. Urgent comes from an overdue issue, not the score, and can show while score sharing is off.")).toBeInTheDocument();
  });

  it.each([
    ["en", "bargaining unit", "Bargaining unit", "All"],
    ["es", "unidad de negociación", "Campaña", "Sin filtro"],
  ])("uses the organization's chapter term in Explorer filters and columns in %s", (lang, term, label, noFilter) => {
    render(<LanguageProvider lang={lang} labelOverrides={{ "term.chapter": term }}>
      <AnalyticsExplorerPanel workspace={smallOrganization()} lang={lang} />
    </LanguageProvider>);

    const filter = screen.getByRole("combobox", { name: label });
    expect(screen.getByRole("columnheader", { name: label })).toBeVisible();
    expect(within(filter).getByRole("option", { name: noFilter })).toHaveValue("");
    expect(within(filter).getByRole("option", { name: "Harbor Chapter" })).toHaveValue("chapter-small");
    expect(screen.getAllByRole("cell", { name: "Harbor Chapter" })).toHaveLength(PEOPLE.length + 1);
  });

  it("names the workers in the Health tree while the chapter's own score keeps its floor", () => {
    render(<OrganizationHealthPanel workspace={smallOrganization()} />);
    for (const [name] of [...PEOPLE, ["Blair Hidden"]]) expect(screen.getByText(name)).toBeInTheDocument();
    expect(screen.getByText("This campaign's own score shows once it has at least 25 workers. Authorized named workers appear below.")).toBeInTheDocument();
  });

  it("says the same in Spanish in the Explorer", () => {
    render(<AnalyticsExplorerPanel workspace={smallOrganization()} lang="es" />);
    expect(screen.getByText("Quienes son miembros del comité ven por nombre a los trabajadores que cubren. Líderes de campaña, Asesores/as, Administradores/as y quien tiene la presidencia de campaña solo ven a los trabajadores por nombre en campañas de 25 trabajadores activos o menos, contando toda la campaña. La puntuación y las etiquetas de apoyo aparecen salvo si la persona decidió ocultar la puntuación. Urgente proviene de un asunto vencido, no de la puntuación, y puede aparecer aunque no se comparta la puntuación.")).toBeInTheDocument();
  });


  it.each([
    {
      lang: "en", term: "bargaining unit", plural: "bargaining units",
      summary: "Bargaining unit health and transparent worker support signals. Issue volume never lowers a worker score.",
      protectedScore: "This bargaining unit's own score shows once it has at least 25 workers. Authorized named workers appear below.",
    },
    {
      lang: "es", term: "unidad de negociación", plural: "unidades de negociación",
      summary: "Salud de campañas y señales transparentes de apoyo. La cantidad de asuntos nunca reduce una puntuación.",
      protectedScore: "Para que aparezca la puntuación, tiene que haber al menos 25 trabajadores por campaña. Abajo aparecen los trabajadores que tienes permiso para ver por nombre.",
    },
  ])("uses the organization's chapter terms in the $lang Health tree", ({ lang, term, plural, summary, protectedScore }) => {
    render(<LanguageProvider lang={lang} labelOverrides={{ "term.chapter": term, "term.chapters": plural }}>
      <OrganizationHealthPanel workspace={smallOrganization()} lang={lang} />
    </LanguageProvider>);

    expect(screen.getByText(summary)).toBeVisible();
    expect(screen.getByText(protectedScore)).toBeVisible();
    expect(screen.getByRole("heading", { name: "Harbor Chapter" })).toBeVisible();
  });
});
