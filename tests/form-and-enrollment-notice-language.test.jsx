import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NotificationsDialog } from "../src/components/Dialogs.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { notificationPresentation } from "../src/lib/notificationBody.js";
import { SearchView } from "../src/views/SearchView.jsx";

const label = "Union Base $& {value} — Open Forms to read the note.";
const approval = {
  en: {
    title: "Form approved",
    ending: " — reviewed and approved by your committee member. Your Union Ground official filing copy is ready to download.",
    prompt: " Open Forms to read your committee member's note.",
  },
  es: {
    title: "Formulario aprobado",
    ending: " — revisado y aprobado por tu miembro del comité. Ya puedes descargar tu copia oficial de Union Ground.",
    prompt: " Abre Formularios para leer la nota de tu miembro del comité.",
  },
};
const returned = {
  en: ["Form returned", `${label} — returned by your committee member for changes. Open Forms to read the note.`],
  es: ["Formulario devuelto", `${label} — devuelto por tu miembro del comité para cambios. Abre Formularios para leer su nota.`],
};
const enrollment = {
  en: [
    "Two-step sign-in was turned on",
    "An authenticator was added to your account. If this was not you, contact your local office immediately — an admin can remove it and sign out any open sessions.",
  ],
  es: [
    "Se activó la verificación en dos pasos",
    "Se agregó un autenticador a tu cuenta. Si no fuiste tú, contacta a tu oficina local de inmediato — un administrador puede quitarlo y cerrar las sesiones abiertas.",
  ],
};

function approvalCopy(lang, hasPrompt = false) {
  const { title, ending, prompt } = approval[lang];
  return [title, label + ending + (hasPrompt ? prompt : "")];
}

function storedNotice(kind, key, [title, body]) {
  return { id: title, copy_key: key, kind, title, body, read_at: null };
}

function dialog(lang, row) {
  return (
    <LanguageProvider lang={lang}>
      <NotificationsDialog notifications={[row]} onOpenDestination={vi.fn()} onReadAll={vi.fn()} onClose={vi.fn()} />
    </LanguageProvider>
  );
}

const fixtures = [
  { name: "current approval", kind: "forms", key: null, en: approvalCopy("en"), es: approvalCopy("es"), snippet: "revisado y aprobado por tu miembro del comité" },
  { name: "current approval with prompt", kind: "forms", key: null, en: approvalCopy("en", true), es: approvalCopy("es", true), snippet: "revisado y aprobado por tu miembro del comité" },
  { name: "return", kind: "forms", key: null, ...returned, snippet: "devuelto por tu miembro del comité para cambios" },
  { name: "keyed enrollment", kind: "general", key: "mfa.enrolled", ...enrollment, snippet: "contacta a tu oficina local de inmediato" },
  { name: "older enrollment", kind: "general", key: null, ...enrollment, snippet: "contacta a tu oficina local de inmediato" },
];

describe("website form decisions and two-step enrollment notices", () => {
  it.each(fixtures)("shows $name in either language as a plain notice", ({ kind, key, en, es }) => {
    const english = storedNotice(kind, key, en);
    const spanish = storedNotice(kind, key, es);
    const { rerender } = render(dialog("es", english));
    const notice = within(screen.getByText(spanish.title).closest("article"));
    expect(notice.getByText(spanish.body)).toBeVisible();
    expect(notice.queryByRole("button")).not.toBeInTheDocument();
    rerender(dialog("en", spanish));
    expect(within(screen.getByText(english.title).closest("article")).getByText(english.body)).toBeVisible();
  });

  it.each(fixtures)("finds $name in Search under the stored and displayed titles", ({ kind, key, en, es, snippet }) => {
    render(
      <LanguageProvider lang="es">
        <SearchView data={{ notifications: [storedNotice(kind, key, en)] }} onOpenResult={vi.fn()} />
      </LanguageProvider>,
    );
    for (const title of [en[0], es[0]]) {
      fireEvent.change(screen.getByRole("searchbox"), { target: { value: title } });
      expect(screen.getByRole("button", { name: (text) => text.includes(es[0]) })).toHaveTextContent(snippet);
    }
  });

  it.each(fixtures)("keeps $name when kind, key or template wording differs", ({ kind, key, en, es }) => {
    const row = storedNotice(kind, key, en);
    for (const other of [
      { ...row, kind: "tasks" },
      { ...row, copy_key: "cosign.approved" },
      { ...row, title: `${row.title} today` },
      { ...row, body: row.body.replace(/\.$/, " today.") },
      { ...row, body: es[1] },
    ]) {
      expect(notificationPresentation(other, { lang: "es" })).toEqual({ title: other.title, body: other.body });
    }
  });

  it("leaves a blank label and a historic return with an inline note as written", () => {
    const rows = [
      storedNotice("forms", null, [approval.en.title, `  ${approval.en.ending}`]),
      storedNotice("forms", null, [returned.en[0], `${label} — returned by your steward for changes. Note: Call when you can.`]),
    ];
    for (const row of rows) {
      expect(notificationPresentation(row, { lang: "es" })).toEqual({ title: row.title, body: row.body });
    }
  });
});
