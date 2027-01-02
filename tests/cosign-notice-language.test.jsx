import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NotificationsDialog } from "../src/components/Dialogs.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { SearchView } from "../src/views/SearchView.jsx";

const invitation = {
  key: "cosign.invited",
  en: ["Co-sign invitation", "A worker invited you to co-sign a group workplace issue. Open Forms to review and accept or decline."],
  es: ["Invitación para cofirmar", "Un trabajador te invitó a cofirmar un asunto laboral de grupo. Abre Formularios para revisarlo y aceptar o rechazar."],
};
const acceptance = {
  key: "cosign.accepted",
  en: ["Co-signer accepted", "A worker accepted your invitation to co-sign your group workplace issue."],
  es: ["Cofirma aceptada", "Un trabajador aceptó tu invitación para cofirmar tu asunto laboral de grupo."],
};
const copyPairs = [
  invitation, acceptance,
  {
    key: "cosign.withdrew",
    en: ["Co-signer withdrew", "A co-signer withdrew from your group workplace issue."],
    es: ["Una cofirma se retiró", "Un cofirmante se retiró de tu asunto laboral de grupo."],
  },
  {
    key: "cosign.reaffirm",
    en: ["Re-affirm your co-signature", "A group workplace issue you co-signed was edited. Please review and re-affirm your co-signature."],
    es: ["Reconfirma tu cofirma", "Se editó un asunto laboral de grupo que cofirmaste. Revísalo y reconfirma tu cofirma."],
  },
  {
    key: "cosign.approved",
    en: ["Group workplace issue approved", "A group workplace issue you co-signed was approved by a committee member."],
    es: ["Asunto laboral de grupo aprobado", "Un miembro del comité aprobó un asunto laboral de grupo que cofirmaste."],
  },
];

function storedNotice(key, [title, body]) {
  return { id: key, kind: "forms", copy_key: key, title, body, created_at: "2026-12-02T09:00:00Z", read_at: null };
}

function dialog(lang, notifications, open = vi.fn()) {
  return (
    <LanguageProvider lang={lang}>
      <NotificationsDialog notifications={notifications} onOpenDestination={open}
        onReadAll={vi.fn()} onClose={vi.fn()} />
    </LanguageProvider>
  );
}

describe("web co-sign notice language", () => {
  it.each(copyPairs)("switches $key between English and Spanish", ({ key, en, es }) => {
    const english = storedNotice(key, en);
    const spanish = storedNotice(key, es);
    const open = vi.fn();
    const { rerender } = render(dialog("en", [english], open));
    expect(screen.getByText(english.title)).toBeVisible();
    rerender(dialog("es", [english], open));

    const notice = within(screen.getByText(spanish.title).closest("article"));
    expect(notice.getByText(spanish.body)).toBeVisible();
    if (key === invitation.key) {
      fireEvent.click(notice.getByRole("button", { name: /Invitación para cofirmar/ }));
      expect(open).toHaveBeenCalledExactlyOnceWith({ view: "forms", path: "/m/forms" }, english);
    } else {
      expect(notice.queryByRole("button")).toBeNull();
    }

    rerender(dialog("en", [spanish], open));
    expect(screen.getByText(english.title)).toBeVisible();
    expect(screen.getByText(english.body)).toBeVisible();
  });

  it.each(copyPairs.slice(0, 4))("localizes legacy unkeyed $key in its historical kinds", ({ key, en, es }) => {
    const english = { ...storedNotice(key, en), copy_key: null };
    const spanish = { ...storedNotice(key, es), copy_key: null };
    const { rerender } = render(dialog("es", [{ ...english, kind: "general" }]));
    expect(screen.getByText(spanish.title)).toBeVisible();
    expect(screen.getByText(spanish.body)).toBeVisible();
    expect(screen.queryByRole("button", { name: spanish.title })).not.toBeInTheDocument();
    rerender(dialog("es", [english]));
    expect(screen.getByText(spanish.title)).toBeVisible();
    expect(screen.getByText(spanish.body)).toBeVisible();
    rerender(dialog("en", [spanish]));
    expect(screen.getByText(english.title)).toBeVisible();
    expect(screen.getByText(english.body)).toBeVisible();
    rerender(dialog("en", [{ ...spanish, kind: "general" }]));
    expect(screen.getByText(spanish.title)).toBeVisible();
    expect(screen.getByText(spanish.body)).toBeVisible();
  });

  it("preserves authored copy and notices that match only part of a template", () => {
    const english = storedNotice(acceptance.key, acceptance.en);
    const [spanishTitle, spanishBody] = acceptance.es;
    const authoredBody = `${english.body} Bring a signed copy to the meeting.`;
    render(dialog("es", [
      { ...english, id: "authored", body: authoredBody },
      { ...english, id: "other-kind", kind: "general" },
      { ...english, id: "other-key", copy_key: invitation.key },
      { ...english, id: "unkeyed-other-kind", copy_key: null, kind: "cases" },
      { ...english, id: "unkeyed-authored", copy_key: null, body: english.body.replace("accepted", "reviewed") },
      { ...english, id: "other-title", title: "Co-signer update" },
      { ...english, id: "mixed-language", body: spanishBody },
    ]));
    expect(screen.getByText(authoredBody)).toBeVisible();
    expect(screen.getByText(english.body.replace("accepted", "reviewed"))).toBeVisible();
    expect(screen.getAllByText(english.body)).toHaveLength(4);
    expect(screen.getByText("Co-signer update")).toBeVisible();
    expect(screen.queryByText(spanishTitle)).not.toBeInTheDocument();
  });

  it("shows the Spanish legacy co-sign notice in Search under either title", () => {
    const english = { ...storedNotice(acceptance.key, acceptance.en), copy_key: null };
    const [spanishTitle, spanishBody] = acceptance.es;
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
