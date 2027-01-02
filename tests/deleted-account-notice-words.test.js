// @vitest-environment node
// #15601: the database puts "Deleted account" (or "Someone", in a notification
// from before the change) where a name was, in the language the notification
// was written in. The website shows those words in the reader's language and
// still recognizes the notification.
import { describe, expect, it } from "vitest";
import { notificationPresentation } from "../src/lib/notificationBody.js";

const show = (item, lang) => notificationPresentation({ copy_key: null, ...item }, { lang, chapterId: "rowan", canOpenDestination: true });

describe("a notification whose person has no account (#15601)", () => {
  it.each([
    ["en", "Deleted account", "Deleted account assigned you a task", "Cuenta eliminada te asignó una tarea"],
    ["es", "Cuenta eliminada", "Deleted account assigned you a task", "Cuenta eliminada te asignó una tarea"],
    ["en", "Someone", "Someone assigned you a task", "Alguien te asignó una tarea"],
    ["es", "Alguien", "Someone assigned you a task", "Alguien te asignó una tarea"],
  ])("written in %s as %s", (written, name, english, spanish) => {
    const item = written === "es"
      ? { kind: "tasks", copy_key: "task.assigned", title: `${name} te asignó una tarea`, body: "Abre Tareas para ver tu lista." }
      : { kind: "tasks", copy_key: "task.assigned", title: `${name} assigned you a task`, body: "Open Tasks to see what is on your list." };
    expect(show(item, "en").title).toBe(english);
    expect(show(item, "es").title).toBe(spanish);
  });

  it("in a channel, a case note and a member request", () => {
    expect(show({ kind: "messages", copy_key: "channel.mention", source_chapter_id: "rowan", title: "Deleted account mentioned you in a campaign channel", body: "Open Messages to read it." }, "es").title).toBe("Cuenta eliminada te mencionó en un canal de la campaña");
    expect(show({ kind: "cases", copy_key: "case.note.mention", title: "Cuenta eliminada te mencionó en una nota de un asunto", body: "Abre Seguimiento de asuntos para leer la nota." }, "en").title).toBe("Deleted account mentioned you on an issue note");
    expect(show({ kind: "general", copy_key: "requests.access_requested", title: "Role requested", body: "Deleted account asked for a staff role in Rowan chapter. Approve or decline it under Requests." }, "es").body).toContain("Cuenta eliminada pidió");
  });

  it("leaves a name alone that only contains those words", () => {
    expect(show({ kind: "tasks", copy_key: "task.assigned", title: "Someone Rowan assigned you a task", body: "Open Tasks to see what is on your list." }, "es").title).toBe("Someone Rowan te asignó una tarea");
  });
});
