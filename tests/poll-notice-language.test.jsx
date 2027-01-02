import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NotificationsDialog } from "../src/components/Dialogs.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { notificationPresentation } from "../src/lib/notificationBody.js";
import { SearchView } from "../src/views/SearchView.jsx";

// The notices of tests/fixtures/setback-notices.json in this edition's words, as the app knows them.
const setbacks = [
  {
    key: "requests.access.declined",
    kind: "general",
    en: [
      "Role request not approved",
      "Your request for a staff role in {chapter} was not approved. Check Requests or ask a committee member what you can do next."
    ],
    es: [
      "Solicitud de rol no aprobada",
      "No se aprobó tu solicitud de un rol de personal en {chapter}. Revisa Solicitudes o pregunta a un miembro del comité qué puedes hacer ahora."
    ]
  },
  {
    key: "requests.suggestion.declined",
    kind: "general",
    en: [
      "Invitation suggestion not approved",
      "Your suggestion to invite {name} to {chapter} was not approved. Check Requests or ask a committee member what you can do next."
    ],
    es: [
      "Sugerencia de invitación no aprobada",
      "No se aprobó tu sugerencia de invitar a {name} a {chapter}. Revisa Solicitudes o pregunta a un miembro del comité qué puedes hacer ahora."
    ]
  },
  {
    key: "governance.leadership_claim.rejected",
    kind: "general",
    en: [
      "Campaign leadership claim not approved",
      "An administrator did not approve your request to lead {chapter}. Ask an administrator at your organization about your options."
    ],
    es: [
      "Solicitud de liderazgo no aprobada",
      "Un administrador no aprobó tu solicitud para dirigir {chapter}. Pregunta a un administrador de tu organización qué opciones tienes."
    ]
  },
  {
    key: "governance.leadership_claim.lapsed",
    kind: "general",
    en: [
      "Campaign leadership claim closed",
      "Your request to lead {chapter} closed because the campaign no longer meets the requirements. Ask an administrator at your organization what changed."
    ],
    es: [
      "Solicitud de liderazgo cerrada",
      "Tu solicitud para dirigir {chapter} se cerró porque la campaña ya no cumple los requisitos. Pregunta a un administrador de tu organización qué cambió."
    ]
  },
  {
    key: "cosign.withdrew",
    kind: "forms",
    en: [
      "Co-signer withdrew",
      "Someone withdrew their signature from your group workplace issue. Open Forms and ask a committee member to review the next step with you."
    ],
    es: [
      "Una cofirma se retiró",
      "Alguien retiró su firma de tu asunto laboral de grupo. Abre Formularios y pide a un miembro del comité que revise contigo el siguiente paso."
    ]
  },
  {
    key: "poll.low_participation",
    kind: "general",
    en: [
      "Low turnout on a poll",
      "Your poll closed with low turnout. Ask campaign staff to review participation with you and plan how to reach more people next time."
    ],
    es: [
      "Poca participación en una encuesta",
      "Tu encuesta cerró con poca participación. Pide al personal de la campaña que revise contigo la participación y te ayude a llegar a más personas la próxima vez."
    ]
  }
];

const pollNotices = [
  {
    key: "poll.low_participation",
    kind: "general",
    en: ["Low turnout on a poll", "A poll you created closed with low participation. Open the app for details."],
    es: ["Poca participación en una encuesta", "Una encuesta que creaste cerró con poca participación. Abre la app para ver los detalles."],
    oldEs: ["Poca participación en una votación", "Una votación que creaste cerró con poca participación. Abre la app para ver los detalles."],
  },
  {
    key: "poll.results",
    kind: "votes",
    en: ["Poll results are ready", "A poll you voted in has closed. Open the app to see the results."],
    es: ["Ya están disponibles los resultados de la encuesta", "Una encuesta en la que participaste cerró. Abre la app para ver los resultados."],
    oldEs: ["Los resultados de la votación están listos", "Una votación en la que participaste cerró. Abre la app para ver los resultados."],
  },
];

function noticeRow({ key, kind }, [title, body]) {
  return { id: key, kind, copy_key: key, title, body, created_at: "2026-12-02T09:00:00Z", read_at: null };
}

function dialog(lang, row) {
  return (
    <LanguageProvider lang={lang}>
      <NotificationsDialog notifications={[row]} onOpenDestination={vi.fn()} onReadAll={vi.fn()} onClose={vi.fn()} />
    </LanguageProvider>
  );
}

describe.each(pollNotices)("web notice $key", (notice) => {
  it("uses the reader’s language for currently delivered copy", () => {
    const en = noticeRow(notice, notice.en);
    const es = noticeRow(notice, notice.es);
    const { rerender } = render(dialog("en", en));
    expect(screen.getByText(en.title)).toBeVisible();
    rerender(dialog("es", en));

    const article = within(screen.getByText(es.title).closest("article"));
    expect(article.getByText(es.body)).toBeVisible();
    expect(article.queryByRole("button")).toBeNull();

    rerender(dialog("en", es));
    expect(screen.getByText(en.title)).toBeVisible();
    expect(screen.getByText(en.body)).toBeVisible();
  });

  it("recognizes the old Spanish app pair in both languages", () => {
    const old = noticeRow(notice, notice.oldEs);
    const { rerender } = render(dialog("es", old));
    expect(screen.getByText(notice.es[0])).toBeVisible();
    expect(screen.getByText(notice.es[1])).toBeVisible();
    rerender(dialog("en", old));
    expect(screen.getByText(notice.en[0])).toBeVisible();
    expect(screen.getByText(notice.en[1])).toBeVisible();
  });

  it("keeps authored or unmatched rows as stored", () => {
    const en = noticeRow(notice, notice.en);
    const rows = [
      { ...en, copy_key: null },
      { ...en, copy_key: "poll.other" },
      { ...en, kind: "cases" },
      { ...en, title: "A chapter update" },
      { ...en, body: en.body + " Ask your campaign for more." },
      { ...en, title: notice.oldEs[0], body: notice.es[1] },
    ];
    for (const row of rows) {
      expect(notificationPresentation(row, { lang: "es" })).toEqual({ title: row.title, body: row.body });
    }
  });

  it("finds the notice by its stored and displayed titles in Search", () => {
    const onOpenResult = vi.fn();
    render(
      <LanguageProvider lang="es">
        <SearchView data={{ notifications: [noticeRow(notice, notice.en)] }} onOpenResult={onOpenResult} />
      </LanguageProvider>,
    );
    const search = screen.getByRole("searchbox");
    const resultName = new RegExp(notice.es[0]);
    fireEvent.change(search, { target: { value: notice.en[0] } });
    expect(screen.getByRole("button", { name: resultName })).toHaveTextContent(notice.es[1]);
    fireEvent.change(search, { target: { value: notice.es[0] } });
    fireEvent.click(screen.getByRole("button", { name: resultName }));
    expect(onOpenResult).toHaveBeenCalledExactlyOnceWith({ notifications: true });
  });
});

describe.each(setbacks)("signed-in setback $key", (notice) => {
  const fill = (text) => text.replace("{name}", () => "Rui $&").replace("{chapter}", () => "Árbol {name} " + "a".repeat(110));
  it.each(["en", "es"])("renders either stored language in %s without changing names", (lang) => {
    const [title, body] = notice[lang].map(fill);
    for (const stored of ["en", "es"]) {
      const row = noticeRow(notice, notice[stored].map(fill));
      const view = render(dialog(lang, row));
      expect(within(screen.getByText(title).closest("article")).getByText(body)).toBeVisible();
      view.unmount();
    }
  });

  it("requires the key, kind, title, body and an unambiguous boundary", () => {
    const row = noticeRow(notice, notice.en.map(fill));
    for (const change of [
      { copy_key: "other" }, { copy_key: null }, { kind: "events" },
      { title: notice.es[0] }, { body: row.body + " More." },
      ...(notice.key === "requests.suggestion.declined" ? [{ body: row.body.replace("Rui", "Rui to Kim") }] : []),
    ]) {
      const stored = { ...row, ...change };
      expect(notificationPresentation(stored, { lang: "es" })).toEqual({ title: stored.title, body: stored.body });
    }
  });
});
