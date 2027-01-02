import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createAnnouncementApi } from "../src/features/platformAnnouncements/api.js";
import { PlatformAnnouncementPublisher } from "../src/features/platformAnnouncements/PlatformAnnouncementPublisher.jsx";

const draft = { id: "post", revision: 1, state: "draft", title_en: "Example", title_es: "Ejemplo",
  body_en: "Release notes", body_es: "Notas de la versión", expires_at: "2099-12-31T15:00:00Z" };
const edits = { en: "Edited title", es: "Título editado" };
const labels = {
  en: { edit: "Edit draft", title: "English title", save: "Save draft", review: "Review", publish: "Publish", withdraw: "Withdraw",
    reviewBlocked: "Check the review statement above to enable Review.",
    expiry: "The draft was not saved. Choose an expiration date and time in the future.",
    stale: "The update was not published. It may have changed or expired. Select Newest updates before trying again.",
    unknown: "We could not confirm that the draft was saved. Select Newest updates to check before trying again.",
    denied: "The update was not withdrawn. This update is unavailable to change, or your account does not have permission.",
    transitionRefreshFailed: "The change went through, but the workspace did not refresh. Select Newest updates before making another change.",
    saved: "Draft saved.", refreshFailed: "Draft saved, but the workspace did not refresh. Select Newest updates before making another change." },
  es: { edit: "Editar borrador", title: "Título en inglés", save: "Guardar borrador", review: "Revisar", publish: "Publicar", withdraw: "Retirar",
    reviewBlocked: "Marca la declaración de revisión de arriba para habilitar Revisar.",
    expiry: "No se guardó el borrador. Elige una fecha y hora de vencimiento futuras.",
    stale: "No se publicó la novedad. Es posible que haya cambiado o vencido. Selecciona Novedades recientes antes de volver a intentarlo.",
    unknown: "No pudimos confirmar que se guardó el borrador. Selecciona Novedades recientes para comprobarlo antes de volver a intentarlo.",
    denied: "No se retiró la novedad. No se puede modificar esta novedad o tu cuenta no tiene permiso.",
    transitionRefreshFailed: "Se aplicó el cambio, pero no se actualizó el espacio de trabajo. Selecciona Novedades recientes antes de hacer otro cambio.",
    saved: "Borrador guardado.", refreshFailed: "Se guardó el borrador, pero no se actualizó el espacio de trabajo. Selecciona Novedades recientes antes de hacer otro cambio." },
};

function mount(locale, respond, post = draft) {
  const initial = { posts: [post], audit: [] };
  const rpc = vi.fn(async (_name, args) => respond(args.p_action, initial));
  render(<PlatformAnnouncementPublisher api={createAnnouncementApi({ rpc }, "org")} locale={locale} initial={initial} />);
  return rpc;
}

function editAndSave(c, locale) {
  fireEvent.click(screen.getByRole("button", { name: c.edit }));
  const title = screen.getByRole("textbox", { name: c.title });
  fireEvent.change(title, { target: { value: edits[locale] } });
  const form = screen.getByRole("button", { name: c.save }).closest("form");
  fireEvent.submit(form);
  return { title, form: within(form) };
}

describe.each(["en", "es"])("publishing feedback (%s)", (locale) => {
  const c = labels[locale];

  it("names a server-refused expiry next to Save and keeps the draft", async () => {
    mount(locale, () => ({ error: { code: "22023", message: "invalid platform update expiry" } }));
    const { form, title } = editAndSave(c, locale);
    expect(await form.findByRole("alert")).toHaveTextContent(c.expiry);
    expect(title).toHaveValue(edits[locale]);
  });

  it.each(["PT409", "40001"])("names a stale publish with code %s next to that update", async (code) => {
    mount(locale, () => ({ error: { code, message: "platform update revision changed" } }), { ...draft, state: "reviewed" });
    const row = within(screen.getByRole("article"));
    fireEvent.click(row.getByRole("button", { name: c.publish }));
    expect(await row.findByRole("alert")).toHaveTextContent(c.stale);
  });

  it("explains a refused withdrawal without exposing server text", async () => {
    mount(locale, () => ({ error: { code: "42501", message: "private response text" } }));
    const row = within(screen.getByRole("article"));
    fireEvent.click(row.getByRole("button", { name: c.withdraw }));
    expect(await row.findByRole("alert")).toHaveTextContent(c.denied);
    expect(screen.queryByText("private response text")).not.toBeInTheDocument();
  });

  it("distinguishes a completed transition from its failed refresh", async () => {
    mount(locale, (action) => action === "withdraw_platform_announcement"
      ? { data: true } : { error: { code: "503" } });
    const row = within(screen.getByRole("article"));
    fireEvent.click(row.getByRole("button", { name: c.withdraw }));
    expect(await row.findByRole("status")).toHaveTextContent(c.transitionRefreshFailed);
    expect(row.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("calls a lost save reply unconfirmed and leaves the draft in place", async () => {
    const rpc = mount(locale, () => { throw new TypeError("private response text"); });
    const { form, title } = editAndSave(c, locale);
    expect(await form.findByRole("alert")).toHaveTextContent(c.unknown);
    expect(screen.queryByText("private response text")).not.toBeInTheDocument();
    expect(title).toHaveValue(edits[locale]);
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("explains a blocked Review without allowing it to run", () => {
    const rpc = mount(locale, () => ({ data: true }));
    const button = screen.getByRole("button", { name: c.review });
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveAccessibleDescription(c.reviewBlocked);
    fireEvent.click(button);
    expect(screen.getByRole("alert")).toHaveTextContent(c.reviewBlocked);
    expect(rpc).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(button).not.toHaveAttribute("aria-disabled");
  });

  it.each([true, false])("confirms a saved draft even when its refresh fails (%s)", async (refreshes) => {
    mount(locale, (action, initial) => {
      if (action === "save_platform_announcement_draft") return { data: { id: "post", revision: 2 } };
      return refreshes ? { data: initial } : { error: { code: "503" } };
    });
    const { form, title } = editAndSave(c, locale);
    await form.findByText(refreshes ? c.saved : c.refreshFailed, { selector: "[role='status']" });
    fireEvent.change(title, { target: { value: "Another edit" } });
    expect(form.queryByRole("status")).not.toBeInTheDocument();
  });
});
