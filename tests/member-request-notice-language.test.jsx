import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NotificationsDialog } from "../src/components/Dialogs.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { notificationPresentation } from "../src/lib/notificationBody.js";
import { SearchView } from "../src/views/SearchView.jsx";

const member = "Mónica $& {value} de la Cruz";
const invitee = "Rui $& Álvarez";
const chapter = "North & West $& {chapter}";
const pairings = [
  {
    key: "requests.access_requested",
    en: ["Role requested", `${member} asked for a staff role in ${chapter}. Approve or decline it under Requests.`],
    es: ["Rol solicitado", `${member} pidió un rol de personal en ${chapter}. Apruébalo o recházalo en Solicitudes.`],
  },
  {
    key: "requests.access.approved",
    en: ["Role request approved", `Your request for a staff role in ${chapter} was approved.`],
    es: ["Solicitud de rol aprobada", `Tu solicitud de un rol de personal en ${chapter} fue aprobada.`],
  },
  {
    key: "requests.access.declined",
    en: ["Role request not approved", `Your request for a staff role in ${chapter} was not approved.`],
    es: ["Solicitud de rol no aprobada", `Tu solicitud de un rol de personal en ${chapter} no fue aprobada.`],
  },
  {
    key: "requests.invitation_suggested",
    en: ["Invitation suggested", `${member} suggested inviting someone to ${chapter}. Approve or decline it under Requests.`],
    es: ["Invitación sugerida", `${member} sugirió invitar a alguien a ${chapter}. Apruébala o recházala en Solicitudes.`],
  },
  {
    key: "requests.suggestion.approved",
    en: ["Invitation suggestion approved", `Your suggestion to invite ${invitee} to ${chapter} was approved, and the invitation is on its way.`],
    es: ["Sugerencia de invitación aprobada", `Tu sugerencia de invitar a ${invitee} a ${chapter} fue aprobada y la invitación va en camino.`],
  },
  {
    key: "requests.suggestion.declined",
    en: ["Invitation suggestion not approved", `Your suggestion to invite ${invitee} to ${chapter} was not approved.`],
    es: ["Sugerencia de invitación no aprobada", `Tu sugerencia de invitar a ${invitee} a ${chapter} no fue aprobada.`],
  },
];

function storedNotice(key, [title, body]) {
  return { id: key, copy_key: key, kind: "general", title, body, read_at: null };
}

function dialog(lang, row) {
  return (
    <LanguageProvider lang={lang}>
      <NotificationsDialog notifications={[row]} onReadAll={vi.fn()} onClose={vi.fn()} />
    </LanguageProvider>
  );
}

describe("website member request notice language", () => {
  it.each(pairings)("shows $key in both languages while preserving stored values", ({ key, en, es }) => {
    const english = storedNotice(key, en);
    const spanish = storedNotice(key, es);
    const { rerender } = render(dialog("es", english));
    expect(within(screen.getByText(spanish.title).closest("article")).getByText(spanish.body)).toBeVisible();
    rerender(dialog("en", spanish));
    expect(within(screen.getByText(english.title).closest("article")).getByText(english.body)).toBeVisible();
  });

  it.each(pairings)("finds $key in Search under either title", ({ key, en, es }) => {
    const english = storedNotice(key, en);
    const [spanishTitle, spanishBody] = es;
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

  it.each(pairings)("preserves $key when its metadata or fixed wording differs", ({ key, en, es }) => {
    const english = storedNotice(key, en);
    for (const row of [
      { ...english, copy_key: null },
      { ...english, copy_key: "workflow.reminder.task" },
      { ...english, kind: "forms" },
      { ...english, title: `${english.title} today` },
      { ...english, body: english.body.replace(/\.$/, " today.") },
      { ...english, body: es[1] },
    ]) {
      expect(notificationPresentation(row, { lang: "es" })).toEqual({ title: row.title, body: row.body });
    }
  });

  it.each([
    ["en", "es", "Ana to West to East"],
    ["en", "es", "Ana to to East"],
    ["en", "es", "Ana to West to \u00a0"],
    ["en", "es", "\u00a0 to West to East"],
    ["en", "es", "Ana to \u00a0"],
    ["en", "es", "  to East"],
    ["es", "en", "Ana a a Este"],
    ["es", "en", "Ana a Oeste a \u00a0"],
    ["es", "en", "\u00a0 a Oeste a Este"],
  ])("preserves %s copy for a %s reader when values are %j", (from, to, values) => {
    const [title] = pairings[5][from];
    const body = from === "en"
      ? `Your suggestion to invite ${values} was not approved.`
      : `Tu sugerencia de invitar a ${values} no fue aprobada.`;
    const row = storedNotice("requests.suggestion.declined", [title, body]);
    expect(notificationPresentation(row, { lang: to })).toEqual({ title, body });
  });

  it("preserves a role decision with a blank chapter", () => {
    const row = storedNotice("requests.access.approved", ["Role request approved", "Your request for a staff role in \u00a0 was approved."]);
    expect(notificationPresentation(row, { lang: "es" })).toEqual({ title: row.title, body: row.body });
  });
});
