import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NotificationsDialog } from "../src/components/Dialogs.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { notificationDestination } from "../src/lib/notificationDestinations.js";

// BUG-UG-NOTIFICATION-ITEMS-DO-NOT-OPEN-WHAT-THEY-ANNOUNCE-20261004:
// clicking "Meeting minutes published" did nothing. A notice whose copy key
// names one place is now a real button that opens it; any other notice stays
// plain text, never a control that goes nowhere.

const minutes = {
  id: "n-minutes", title: "Meeting minutes published", body: "HHS Chapter Meeting — September 17, 2026 is ready in Chapter record.",
  created_at: "2026-10-04T06:50:00Z", read_at: null, kind: "general", copy_key: "institutional.minutes.published", source_chapter_id: "hhs",
};
const plain = {
  id: "n-plain", title: "New campaign update", body: "The latest campaign broadcast is ready.",
  created_at: "2026-10-04T06:40:00Z", read_at: null, kind: "general", copy_key: null,
};
const unknown = { ...plain, id: "n-unknown", title: "Two-step sign-in was turned on", copy_key: "security.mfa_enabled" };

function renderDialog(onOpenDestination = vi.fn(), chapterId = "hhs") {
  render(
    <LanguageProvider lang="en">
      <NotificationsDialog notifications={[minutes, plain, unknown]} onClose={vi.fn()} onReadAll={vi.fn()} onOpenDestination={onOpenDestination} chapterId={chapterId} />
    </LanguageProvider>,
  );
  return onOpenDestination;
}

describe("notifications that open what they announce", () => {
  it("maps only the keys that name one place", () => {
    expect(notificationDestination(minutes, { chapterId: "hhs" })).toEqual({ view: "hub", path: "/m/organize/record" });
    expect(notificationDestination(plain, { chapterId: "hhs" })).toBeNull();
    expect(notificationDestination(unknown, { chapterId: "hhs" })).toBeNull();
    expect(notificationDestination({ copy_key: "constructor" })).toBeNull();
    expect(notificationDestination(null)).toBeNull();
  });

  it("opens the chapter record from the minutes notice by pointer", () => {
    const onOpen = renderDialog();
    fireEvent.click(screen.getByRole("button", { name: /Meeting minutes published/ }));
    expect(onOpen).toHaveBeenCalledWith({ view: "hub", path: "/m/organize/record" }, minutes);
  });

  it("is a native button, so the keyboard reaches and activates it", () => {
    renderDialog();
    const open = screen.getByRole("button", { name: /Meeting minutes published/ });
    expect(open.tagName).toBe("BUTTON");
    expect(open).toHaveAttribute("type", "button");
    open.focus();
    expect(open).toHaveFocus();
  });

  it("leaves a notice without a destination as plain text", () => {
    renderDialog();
    for (const title of ["New campaign update", "Two-step sign-in was turned on"]) {
      const article = screen.getByText(title).closest("article");
      expect(within(article).queryByRole("button")).toBeNull();
    }
  });

  it("stays plain text everywhere when the host offers no navigation", () => {
    render(
      <LanguageProvider lang="en">
        <NotificationsDialog notifications={[minutes]} onClose={vi.fn()} onReadAll={vi.fn()} />
      </LanguageProvider>,
    );
    expect(within(screen.getByText("Meeting minutes published").closest("article")).queryByRole("button")).toBeNull();
  });

  // #3942: minutes published in another of the member's chapters
  // would open the selected chapter's record, so they stay plain text.
  it("opens only minutes from the member's selected chapter", () => {
    expect(notificationDestination(minutes, { chapterId: "transit" })).toBeNull();
    expect(notificationDestination({ ...minutes, source_chapter_id: null }, { chapterId: "hhs" })).toBeNull();
    expect(notificationDestination(minutes, {})).toBeNull();
    renderDialog(vi.fn(), "transit");
    expect(within(screen.getByText("Meeting minutes published").closest("article")).queryByRole("button")).toBeNull();
  });

  // #9507: Admin → Organization shows the selected organization's Local
  // profile, so only that organization's contract reminder opens it.
  it("opens a contract reminder only for the selected organization", () => {
    const reminder = (id, organization_id, title) => ({
      id, title, body: "Your contract ends on June 3, 2027. Open the Campaign profile to check the dates and plan for bargaining.",
      created_at: "2026-12-04T05:00:00Z", read_at: null, kind: "general", copy_key: "contract.expiry.60", organization_id,
    });
    const open = vi.fn();
    render(
      <LanguageProvider lang="en">
        <NotificationsDialog notifications={[reminder("alder", "org-alder", "Alder contract ends within two months"), reminder("birch", "org-birch", "Birch contract ends within two months")]}
          onClose={vi.fn()} onReadAll={vi.fn()} onOpenDestination={open} organizationId="org-alder" allowsDestinationView={(view) => view === "admin"} />
      </LanguageProvider>,
    );
    expect(within(screen.getByText("Birch contract ends within two months").closest("article")).queryByRole("button")).toBeNull();
    fireEvent.click(within(screen.getByText("Alder contract ends within two months").closest("article")).getByRole("button"));
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ view: "admin", path: "/m/admin/organization" }), expect.anything());
  });
});

describe("stored workload reminder names (#9527)", () => {
  it.each([
    ["en", "Workload reminder", "You scheduled this reminder to log your workload. Open Workload log to add an entry.",
      "You scheduled this reminder to log your workload. Open Workplace log to add an entry."],
    ["es", "Recordatorio de carga de trabajo", "Programaste este recordatorio para registrar tu carga de trabajo. Abre Registro de carga para añadir una entrada.",
      "Programaste este recordatorio para registrar tu carga de trabajo. Abre Registro del centro de trabajo para añadir una entrada."],
  ])("names the page in a reminder in %s and keeps every other notice body as stored", (lang, title, current, shown) => {
    const reminder = { ...plain, id: "reminder", kind: "workload", workload_event: "reminder", title, body: current };
    const notices = [
      reminder,
      { ...reminder, id: "new", body: current, read_at: "2026-10-04T07:00:00Z" },
      { ...reminder, id: "receipt", workload_event: "receipt", title: "Workload log received", body: "Your workload log receipt is #1a2b3c4d." },
      { ...reminder, id: "authored", kind: "general", workload_event: null },
      { ...reminder, id: "different-title", title: "Chapter follow-up" },
    ];
    render(<LanguageProvider lang={lang}><NotificationsDialog notifications={notices} onClose={vi.fn()} onReadAll={vi.fn()} /></LanguageProvider>);
    expect(screen.getAllByText(shown)).toHaveLength(2);
    expect(screen.getAllByText(current)).toHaveLength(2);
    expect(screen.getByText("Your workload log receipt is #1a2b3c4d.")).toBeVisible();
  });
});

describe("stored watched-task notice names (#9527)", () => {
  it.each([
    ["en", "A task you watch changed", "A task you watch was updated.", "Open Tasks for the details."],
    ["es", "Cambió una tarea que sigues", "Se actualizó una tarea que sigues.", "Abre Tareas para ver los detalles."],
  ])("omits the retired page name from standard %s notices only", (lang, title, current, direction) => {
    const body = `${current} ${direction}`;
    const notice = { ...plain, kind: "tasks", title, body };
    const notices = [
      { ...notice, id: "keyed", copy_key: "task.watched" },
      { ...notice, id: "legacy" },
      { ...notice, id: "other-title", title: "Custom update" },
      { ...notice, id: "other-kind", kind: "general" },
      { ...notice, id: "other-key", copy_key: "task.assigned" },
      { ...notice, id: "extended", body: body + " Context kept." },
    ];
    render(<LanguageProvider lang={lang}><NotificationsDialog notifications={notices} onClose={vi.fn()} onReadAll={vi.fn()} onOpenDestination={vi.fn()} /></LanguageProvider>);
    const updated = screen.getAllByText(current);
    expect(updated).toHaveLength(2);
    for (const row of updated) expect(within(row.closest("article")).queryByRole("button")).toBeNull();
    expect(screen.getAllByText(body)).toHaveLength(3);
    expect(screen.getByText(body + " Context kept.")).toBeVisible();
  });
});

describe("stored task assignment notice names (#9527)", () => {
  it.each([
    ["en", "Ari assigned you a task", "Open Tasks to see what is on your list.", "On Home, look under Assigned to you."],
    ["es", "Ari te asignó una tarea", "Abre Tareas para ver tu lista.", "En Inicio, busca Asignado a ti."],
  ])("names the member's Home task list in %s assignment notices", (lang, title, body, current) => {
    const notice = { ...plain, kind: "tasks", title, body };
    const notices = [
      { ...notice, id: "keyed", copy_key: "task.assigned" },
      { ...notice, id: "legacy" },
      { ...notice, id: "other-key", copy_key: "task.message" },
      { ...notice, id: "other-kind", kind: "general", copy_key: "task.assigned" },
      { ...notice, id: "other-title", title: "Custom update", copy_key: "task.assigned" },
      { ...notice, id: "extended", body: body + " Context kept." },
    ];
    render(<LanguageProvider lang={lang}><NotificationsDialog notifications={notices} onClose={vi.fn()} onReadAll={vi.fn()} onOpenDestination={vi.fn()} /></LanguageProvider>);
    const updated = screen.getAllByText(current);
    expect(updated).toHaveLength(2);
    for (const row of updated) {
      const article = within(row.closest("article"));
      expect(article.getByText(title)).toBeVisible();
      expect(article.queryByRole("button")).toBeNull();
    }
    expect(screen.getAllByText(body)).toHaveLength(3);
    expect(screen.getByText(body + " Context kept.")).toBeVisible();
  });
});

describe("task conversation notices", () => {
  it.each([
    ["en", "nav.messages", "Ari wrote about a task you are on", "Open Tasks to read the private conversation.", "Open Messages to view your task conversations."],
    ["es", "nav.inbox", "Ari escribió sobre una tarea tuya", "Abre Tareas para leer la conversación privada.", "Abre Mensajes para ver tus conversaciones de tareas."],
  ])("uses the task conversations destination only when available in %s", (lang, messagesLabelKey, title, body, direction) => {
    const notice = { ...plain, kind: "tasks", copy_key: "task.message", title, body };
    const open = vi.fn();
    const dialog = (notifications, allowsDestinationView = () => true) => (
      <LanguageProvider lang={lang}><NotificationsDialog notifications={notifications} chapterId="hhs"
        messagesLabelKey={messagesLabelKey} onOpenDestination={open} allowsDestinationView={allowsDestinationView}
        onClose={vi.fn()} onReadAll={vi.fn()} /></LanguageProvider>
    );
    const { rerender } = render(dialog([notice]));
    expect(screen.getByText(direction)).toBeVisible();
    fireEvent.click(within(screen.getByText(title).closest("article")).getByRole("button"));
    expect(open).toHaveBeenCalledExactlyOnceWith({ view: "messages", path: "/m/messages?filter=task" }, notice);

    rerender(dialog([notice], () => false));
    expect(within(screen.getByText(title).closest("article")).queryByRole("button")).toBeNull();
    expect(screen.queryByText(body)).not.toBeInTheDocument();
    expect(screen.queryByText(direction)).not.toBeInTheDocument();

    for (const item of [{ ...notice, source_chapter_id: "other" }, { ...notice, copy_key: null }]) {
      rerender(dialog([item]));
      expect(within(screen.getByText(title).closest("article")).queryByRole("button")).toBeNull();
      expect(screen.queryByText(body)).not.toBeInTheDocument();
    }
    rerender(dialog([{ ...notice, copy_key: "task.assigned" }]));
    expect(screen.getByText(body)).toBeVisible();
  });
});

describe("stored ballot notice names (#9527)", () => {
  it.each([
    ["en", "Voting is open", "A new ballot is open for your vote. Open Voice to cast it.", "A new vote is open. Open Voting to cast your vote.", "vote.opened"],
    ["en", "Voting closes soon", "A ballot you can vote in closes within a day. Open Voice to cast your vote.", "A vote you can take part in closes within a day. Open Voting to cast your vote.", "vote.closing"],
    ["en", "Ballot results are in", "Results are available for a recent ballot. Open Voice to see them.", "Results are available for a recent vote. Open Voting to see them.", "vote.results"],
    ["es", "La votación está abierta", "Hay una nueva votación abierta. Abre Voz para emitir tu voto.", "Hay una nueva votación abierta. Abre Votaciones para emitir tu voto.", "vote.opened"],
    ["es", "La votación cierra pronto", "Una votación en la que puedes participar cierra en menos de un día. Abre Voz para emitir tu voto.", "Una votación en la que puedes participar cierra en menos de un día. Abre Votaciones para emitir tu voto.", "vote.closing"],
    ["es", "Resultados de la votación", "Ya están los resultados de una votación reciente. Abre Voz para verlos.", "Ya están los resultados de una votación reciente. Abre Votaciones para verlos.", "vote.results"],
  ])("shows the Voting destination on %s notice %s without rewriting other copy", (lang, title, body, current, copyKey) => {
    const notices = [
      { ...plain, id: "recent", kind: "votes", title, body, copy_key: copyKey },
      { ...plain, id: "legacy", kind: "votes", title, body },
      { ...plain, id: "authored", kind: "general", title, body },
      { ...plain, id: "other-key", kind: "votes", title, body, copy_key: "vote.other" },
      { ...plain, id: "unrelated", kind: "votes", title, body: body + " A member wrote this." },
    ];
    render(<LanguageProvider lang={lang}><NotificationsDialog notifications={notices} onClose={vi.fn()} onReadAll={vi.fn()} /></LanguageProvider>);
    expect(screen.getAllByText(current)).toHaveLength(2);
    expect(screen.getAllByText(body)).toHaveLength(2);
    expect(screen.getByText(body + " A member wrote this.")).toBeVisible();
  });
});

describe("stored form approval notice name (#9527)", () => {
  it.each([
    ["en", "Form approved", " — reviewed and approved by your committee member. Your Union Ground official filing copy is ready to download.", " Open Forms to read your committee member's note."],
    ["es", "Formulario aprobado", " — revisado y aprobado por tu miembro del comité. Ya puedes descargar tu copia oficial de Union Ground.", " Abre Formularios para leer la nota de tu miembro del comité."],
  ])("keeps the form title and the committee member's note prompt in %s approvals", (lang, title, suffix, note) => {
    const formTitle = "Archival form";
    const base = { ...plain, kind: "forms", title, body: formTitle + suffix };
    const approved = base.body;
    const notices = [
      { ...base, id: "approval" },
      { ...base, id: "approval-with-note", body: base.body + note },
      { ...base, id: "authored", kind: "general" },
      { ...base, id: "other-key", copy_key: "form.other" },
      { ...base, id: "other-title", title: "Other form notice" },
      { ...base, id: "different-body", body: base.body + " Extra text." },
      { ...base, id: "already-current", body: approved + note },
    ];
    render(<LanguageProvider lang={lang}><NotificationsDialog notifications={notices} onClose={vi.fn()} onReadAll={vi.fn()} /></LanguageProvider>);
    expect(screen.getAllByText(approved)).toHaveLength(4);
    expect(screen.getAllByText(approved + note)).toHaveLength(2);
    expect(screen.getByText(base.body + " Extra text.")).toBeVisible();
  });

  it.each([
    ["en", "time unavailable", "Jan 15, 2026, 12:05 PM EST", "Jul 15, 2026, 1:05 PM EDT"],
    ["es", "hora no disponible", "15 ene 2026, 12:05 p. m. EST", "15 jul 2026, 1:05 p. m. EDT"],
  ])("renders group times and localized missing-time copy in %s", (lang, unavailable, winter, summer) => {
    const values = ["2026-01-15T17:05:00Z", "2026-07-15T17:05:00Z", null, "invalid"];
    render(<LanguageProvider lang={lang}><NotificationsDialog notifications={values.map((created_at, id) => ({ ...plain, id, created_at }))} onClose={vi.fn()} onReadAll={vi.fn()} /></LanguageProvider>);
    const times = [...screen.getByRole("dialog").querySelectorAll("time")];
    expect(times.map((time) => time.dateTime)).toEqual(["2026-01-15T17:05:00.000Z", "2026-07-15T17:05:00.000Z"]);
    expect(times[0]).toHaveTextContent(winter);
    expect(times[1]).toHaveTextContent(summer);
    expect(screen.getAllByText(unavailable)).toHaveLength(2);
  });

  it.each([["en", "Unread"], ["es", "Sin leer"]])("shows and exposes unread status only on unread entries in %s", (lang, label) => {
    const read = { ...plain, id: "read", title: "Read Tamarack update", read_at: "2026-11-08T17:00:00Z" };
    const renderItems = (items) => <LanguageProvider lang={lang}><NotificationsDialog notifications={items} onClose={vi.fn()} onReadAll={vi.fn()} onOpenDestination={vi.fn()} chapterId="hhs" /></LanguageProvider>;
    const { rerender } = render(renderItems([read, minutes, plain]));
    const articles = [...screen.getByRole("dialog").querySelectorAll("article")];
    expect(within(articles[0]).queryByText(label)).toBeNull();
    expect(within(articles[1]).getByText(label)).toBeVisible();
    expect(within(articles[2]).getByText(label)).toBeVisible();
    expect(within(articles[2]).queryByRole("button")).toBeNull();
    expect(within(articles[1]).getByRole("button")).toHaveAccessibleName(new RegExp(label));
    rerender(renderItems([read, { ...minutes, read_at: read.read_at }, { ...plain, read_at: read.read_at }]));
    expect(screen.queryByText(label)).toBeNull();
    expect(screen.getByRole("dialog").querySelectorAll("article.unread")).toHaveLength(0);
  });

  it("says the list is empty and offers no mark-all control", () => {
    render(
      <LanguageProvider lang="en">
        <NotificationsDialog notifications={[]} onClose={vi.fn()} onReadAll={vi.fn()} />
      </LanguageProvider>,
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog.querySelector(".dialog-empty")).toBeInTheDocument();
    expect(dialog.querySelectorAll(".notification-list article")).toHaveLength(0);
    expect(within(dialog).queryByRole("button", { name: "Mark all read" })).toBeNull();
  });

  const deadline = {
    ...plain, id: "n-deadline", kind: "deadlines", copy_key: "deadline.case.today",
    title: "Your issue deadline is today", body: "An issue deadline is due today. Open Issues for the details.",
  };

  it("marks only unread notices as unread and hides mark-all once every notice is read", () => {
    const read = { ...plain, id: "n-read", title: "Already read update", read_at: "2026-10-04T07:00:00Z" };
    const { rerender } = render(
      <LanguageProvider lang="en">
        <NotificationsDialog notifications={[read, minutes]} onClose={vi.fn()} onReadAll={vi.fn()} />
      </LanguageProvider>,
    );
    const items = [...screen.getByRole("dialog").querySelectorAll(".notification-list article")];
    expect(items.map((item) => item.className)).toEqual(["", "unread"]);
    rerender(
      <LanguageProvider lang="en">
        <NotificationsDialog notifications={[read]} onClose={vi.fn()} onReadAll={vi.fn()} />
      </LanguageProvider>,
    );
    expect(screen.getByRole("dialog").querySelector(".notification-list article")).toHaveClass("", { exact: true });
    expect(screen.queryByRole("button", { name: "Mark all read" })).toBeNull();
  });

it.each([
  ["en", "nav.messages", "Messages", "Open Messages to read it."],
  ["es", "nav.messages", "Mensajes", "Abre Mensajes para leerlo."],
  ["en", "nav.inbox", "Messages", "Open Messages to read it."],
  ["es", "nav.inbox", "Mensajes", "Abre Mensajes para leerlo."],
  ["en", "nav.inbox", "Staff inbox", "Open Staff inbox to read it."],
])("names the message destination in %s with %s as %s (#9527)", (lang, messagesLabelKey, name, channelBody) => {
  const notice = {
    ...plain, id: "channel", kind: "messages", copy_key: "channel.mention", source_chapter_id: "hhs",
    title: "Ari mentioned you in a campaign channel", body: "Open Messages to read it.",
  };
  const peer = {
    ...plain, id: "peer", kind: "messages", copy_key: "peer.message",
    title: "New private message", body: "Someone wrote to you in a private conversation. Open Messages to read it.",
    peer_conversation_id: "0d217bf9-cf7c-4a9d-a1e1-fcfcbd82524a",
  };
  const open = vi.fn();
  const labelOverrides = name === "Staff inbox" ? { "nav.inbox": name } : null;
  render(<LanguageProvider lang={lang} labelOverrides={labelOverrides}>
    <NotificationsDialog notifications={[notice, peer]} chapterId="hhs" messagesLabelKey={messagesLabelKey}
      onClose={vi.fn()} onReadAll={vi.fn()} onOpenDestination={open} />
  </LanguageProvider>);
  expect(screen.getByText(channelBody)).toBeVisible();
  const link = screen.getByRole("button", { name: new RegExp(`${lang === "es" ? "Nuevo mensaje privado" : "New private message"}.*${name}`) });
  fireEvent.click(link);
  expect(open).toHaveBeenCalledWith({ view: "messages", path: `/m/messages?peerConversation=${peer.peer_conversation_id}` }, peer);
});

it.each([
  ["en", "Ari set a reminder for channel staff", "Open Messages, then Reminders, to read it.", "Open Messages, then Reminders."],
  ["es", "Ari dejó un recordatorio para el equipo del canal", "Abre Mensajes y luego Recordatorios para leerlo.", "Abre Mensajes y luego Recordatorios."],
])("opens the web Reminders list from a channel staff notice in %s only when available", (lang, title, body, direction) => {
  // The persisted notification does not carry a source chapter.
  const item = { ...plain, kind: "messages", copy_key: "reminder.here", title, body };
  const authored = { ...item, id: "authored", copy_key: null };
  const open = vi.fn();
  const dialog = (allowsDestinationView) => (
    <LanguageProvider lang={lang}>
      <NotificationsDialog notifications={[item, authored]} chapterId="hhs" messagesLabelKey="nav.inbox"
        onClose={vi.fn()} onReadAll={vi.fn()} onOpenDestination={open} allowsDestinationView={allowsDestinationView} />
    </LanguageProvider>
  );
  const { rerender } = render(dialog(() => false));
  const [notice, custom] = screen.getAllByText(title).map((heading) => heading.closest("article"));
  expect(within(notice).queryByRole("button")).not.toBeInTheDocument();
  expect(within(notice).queryByText(body)).not.toBeInTheDocument();
  expect(within(custom).getByText(body)).toBeVisible();

  const route = { view: "messages", path: "/m/messages?filter=reminder" };
  rerender(dialog((view, path) => view === route.view && path === route.path));
  const link = within(notice).getByRole("button");
  expect(within(link).getByText(direction)).toBeVisible();
  fireEvent.click(link);
  expect(open).toHaveBeenCalledWith(route, item);
});

  const renderWith = (allowsDestinationView, onOpen = vi.fn()) => {
    render(<LanguageProvider lang="en"><NotificationsDialog notifications={[deadline]} onClose={vi.fn()} onReadAll={vi.fn()} onOpenDestination={onOpen} allowsDestinationView={allowsDestinationView} chapterId="hhs" /></LanguageProvider>);
    return onOpen;
  };

  it("stays plain text when the hat would refuse Cases", () => {
    renderWith(() => false);
    expect(screen.getByText("Your issue deadline is today")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Your issue deadline is today/ })).toBeNull();
  });

  it.each([
    {
      key: "appointment.reminder.day", opensAppointments: true,
      en: ["One-on-one coming up", "You have a one-on-one within the next day. Open One-on-ones for the details."],
      es: ["Reunión individual próxima", "Tienes una reunión individual dentro del próximo día. Abre Reuniones individuales para ver los detalles."],
    },
    {
      key: "appointment.reminder.hour", opensAppointments: true,
      en: ["One-on-one soon", "Your one-on-one starts within the hour. Open One-on-ones for the details."],
      es: ["Reunión individual en breve", "Tu reunión individual comienza dentro de una hora. Abre Reuniones individuales para ver los detalles."],
    },
    {
      key: "appointment.reminder.hour.steward", opensAppointments: false,
      en: ["Worker one-on-one soon", "A one-on-one on your committee member schedule starts within the hour."],
      es: ["Reunión individual de trabajador en breve", "Una reunión individual de tu agenda de miembro del comité comienza dentro de una hora."],
    },
  ])("renders $key in the language on screen and preserves its destination", ({ key, opensAppointments, en, es }) => {
    const reminder = { ...plain, kind: "appointments", copy_key: key, title: en[0], body: en[1] };
    const onOpen = vi.fn();
    const dialog = (lang, notice) => (
      <LanguageProvider lang={lang}>
        <NotificationsDialog notifications={[notice]} onClose={vi.fn()} onReadAll={vi.fn()} onOpenDestination={onOpen} />
      </LanguageProvider>
    );
    const { rerender } = render(dialog("en", reminder));
    expect(screen.getByText(en[0])).toBeVisible();
    expect(screen.getByText(en[1])).toBeVisible();

    rerender(dialog("es", reminder));
    const article = screen.getByText(es[0]).closest("article");
    expect(within(article).getByText(es[1])).toBeVisible();
    if (opensAppointments) {
      fireEvent.click(within(article).getByRole("button"));
      expect(onOpen).toHaveBeenCalledWith({ view: "appointments", path: "/m/appointments" }, reminder);
    } else {
      expect(within(article).queryByRole("button")).toBeNull();
    }

    rerender(dialog("en", { ...reminder, title: es[0], body: es[1] }));
    expect(screen.getByText(en[0])).toBeVisible();
    expect(screen.getByText(en[1])).toBeVisible();
  });

  it("preserves reminders without a matching system title, body, kind and key", () => {
    const reminder = {
      ...plain, kind: "appointments", copy_key: "appointment.reminder.hour",
      title: "One-on-one soon", body: "Your one-on-one starts within the hour. Open One-on-ones for the details.",
    };
    const notices = [
      { ...reminder, id: "authored", copy_key: null },
      { ...reminder, id: "different-kind", kind: "general" },
      { ...reminder, id: "different-key", copy_key: "appointment.reminder.day" },
      { ...reminder, id: "different-title", title: "Appointment with my committee worker" },
      { ...reminder, id: "different-body", body: "Please bring the paperwork." },
    ];
    render(<LanguageProvider lang="es"><NotificationsDialog notifications={notices} onClose={vi.fn()} onReadAll={vi.fn()} /></LanguageProvider>);
    expect(screen.getAllByText(reminder.title)).toHaveLength(4);
    expect(screen.getAllByText(reminder.body)).toHaveLength(4);
    expect(screen.getByText("Appointment with my committee worker")).toBeVisible();
    expect(screen.getByText("Please bring the paperwork.")).toBeVisible();
  });
});
