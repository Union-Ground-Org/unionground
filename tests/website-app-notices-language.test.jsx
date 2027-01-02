import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NotificationsDialog } from "../src/components/Dialogs.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { notificationPresentation } from "../src/lib/notificationBody.js";

// #12415: four app-written notices a Spanish reader still saw in English in
// website Notifications (the #12331 walk, Dec 4, 2026). None carries a copy key.
const name = "Denise Rivera $& {value} wrote about";
const fixtures = [
  {
    name: "new message from your steward (demo seed)",
    kind: "general",
    en: ["New message from your committee member", "Open Messages to read it."],
    es: ["Nuevo mensaje de tu miembro del comité", "Abre Mensajes para leerlo."],
  },
  {
    name: "new message",
    kind: "messages",
    en: ["New message", "You have a new message in Union Ground."],
    es: ["Nuevo mensaje", "Tienes un mensaje nuevo en Union Ground."],
  },
  {
    name: "message reminder",
    kind: "general",
    en: ["Message reminder", "Open Messages to review your reminder."],
    es: ["Recordatorio de mensaje", "Abre Mensajes para ver tu recordatorio."],
  },
];

function storedNotice(kind, [title, body], copyKey = null) {
  return { id: `${kind}-${title}`, copy_key: copyKey, kind, title, body, read_at: null };
}

function dialog(lang, row) {
  return (
    <LanguageProvider lang={lang}>
      <NotificationsDialog notifications={[row]} onOpenDestination={vi.fn()} onReadAll={vi.fn()} onClose={vi.fn()} />
    </LanguageProvider>
  );
}

describe("website app notices stored without a copy key", () => {
  it.each(fixtures)("shows $name in the reader's language", ({ kind, en, es }) => {
    const { rerender } = render(dialog("es", storedNotice(kind, en)));
    expect(within(screen.getByText(es[0]).closest("article")).getByText(es[1])).toBeVisible();
    rerender(dialog("en", storedNotice(kind, es)));
    expect(within(screen.getByText(en[0]).closest("article")).getByText(en[1])).toBeVisible();
  });

  // The demo seed writes these two in the member's stored language, its
  // Spanish with "su" (messaging-conversations.mjs, messaging-channels.mjs).
  // [LEDGER-1064] adds the message reminder beside the steward notice.
  it.each([
    ["steward notice", ["Nuevo mensaje de su delegado", "Abra Mensajes para leerlo."], fixtures[0]],
    ["message reminder", ["Recordatorio de mensaje", "Abra Mensajes para ver su recordatorio."], fixtures[2]],
  ])("reads the demo seed's Spanish %s in the reader's language", (_, seeded, { en, es }) => {
    expect(notificationPresentation(storedNotice("general", seeded), { lang: "en" })).toEqual({ title: en[0], body: en[1] });
    expect(notificationPresentation(storedNotice("general", seeded), { lang: "es" })).toEqual({ title: es[0], body: es[1] });
  });

  it("names the task-message sender as stored, in the reader's language", () => {
    const english = storedNotice("tasks", [`${name} wrote about a task you are on`, "Open Tasks to read the private conversation."]);
    const spanish = storedNotice("tasks", [`${name} escribió sobre una tarea tuya`, "Abre Tareas para leer la conversación privada."]);
    expect(notificationPresentation(english, { lang: "es" }).title).toBe(`${name} escribió sobre una tarea tuya`);
    expect(notificationPresentation(spanish, { lang: "en" }).title).toBe(`${name} wrote about a task you are on`);
    // The same rule as the keyed task.message notice.
    expect(notificationPresentation(english, { lang: "es" })).toEqual(notificationPresentation({ ...english, copy_key: "task.message" }, { lang: "es" }));
  });

  it.each(fixtures)("keeps $name as stored when its kind, key or wording differs", ({ kind, en }) => {
    const row = storedNotice(kind, en);
    for (const other of [
      { ...row, kind: kind === "general" ? "tasks" : "general" },
      { ...row, copy_key: "cosign.approved" },
      { ...row, title: `${row.title} today` },
      { ...row, body: row.body.replace(/\.$/, "!") },
    ]) {
      expect(notificationPresentation(other, { lang: "es" })).toEqual({ title: other.title, body: other.body });
    }
  });

  it("keeps a task-message notice as stored when it is not the exact template", () => {
    for (const row of [
      storedNotice("tasks", ["  wrote about a task you are on", "Open Tasks to read the private conversation."]),
      storedNotice("tasks", [`${name} wrote about a task you are on`, "Open Tasks to read it."]),
      storedNotice("general", [`${name} wrote about a task you are on`, "Open Tasks to read the private conversation."]),
    ]) {
      expect(notificationPresentation(row, { lang: "es" })).toEqual({ title: row.title, body: row.body });
    }
  });
});
