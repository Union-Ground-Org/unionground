import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CollectiveActionsView, exportCollectiveActionParticipants } from "../src/views/CollectiveActionsView.jsx";

const organizationId = "test-collective-actions";
const actor = { userId: "manager", organizationId, selectedHat: "admin", organizationRoles: ["admin"], membershipStatus: "active", organizationStatus: "active", mfaSatisfied: true };
const cases = [
  ["petition", "signature", "Signature", "Firma"],
  ["rally", "attendee", "Attendee", "Asistencia"],
  ["picket", "attendee", "Attendee", "Asistencia"],
  ["meeting", "attendee", "Attendee", "Asistencia"],
  ["other", "volunteer", "Volunteer", "Voluntariado"],
];

function clientFor(kind) {
  const action = { id: "action-1", title: "Community action", summary: "Plan our next gathering", kind, status: "draft", targetCount: 100, participantCount: 0, viewerCanEdit: true };
  return { rpc: vi.fn(async (name, args) => {
    if (name === "get_collective_actions") return { data: { organizationId, actions: [action] }, error: null };
    if (name === "get_my_chapter_memberships") return { data: [{ selected: true, organizationId, organizationRoles: ["admin"], chapterRoles: [] }], error: null };
    if (name === "request_digital_action_participant_export") return { data: { actionId: action.id, participationKind: args.p_participation_kind, rows: [{ participationKind: args.p_participation_kind, memberName: "Participant", joinedAt: "2026-12-10T12:00:00Z" }] }, error: null };
    return { data: {}, error: null };
  }) };
}

describe.each([false, true])("collective action controls, alternate=%s", (alt) => {
  describe.each(["en", "es"])("language=%s", (lang) => {
    it("keeps people who joined under an earlier action type in the downloaded list", async () => {
      let downloaded;
      Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn((blob) => { downloaded = blob; return "blob:all-participants"; }) });
      Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
      const client = clientFor("rally");
      const original = client.rpc.getMockImplementation();
      client.rpc.mockImplementation(async (name, args) => {
        if (name !== "request_digital_action_participant_export") return original(name, args);
        const names = { signature: "Earlier signer", attendee: "Current attendee", volunteer: "Earlier volunteer" };
        return { data: { actionId: "action-1", actionTitle: "Community action", participationKind: args.p_participation_kind, rows: [{ participationKind: args.p_participation_kind, memberName: names[args.p_participation_kind], joinedAt: "2026-12-10T12:00:00Z" }] }, error: null };
      });
      render(<CollectiveActionsView actor={actor} client={client} alt={alt} lang={lang} />);
      const card = (await screen.findByRole("heading", { name: "Community action" })).closest("article");
      const summary = within(card).getByText(lang === "es" ? "Exportar participantes" : "Export participant list");
      fireEvent.click(summary);
      fireEvent.click(within(summary.closest("details")).getByRole("button"));
      await waitFor(() => expect(downloaded).toBeDefined());
      const csv = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsText(downloaded);
      });
      expect(csv).toContain("Earlier signer");
      expect(csv).toContain("Current attendee");
      expect(csv).toContain("Earlier volunteer");
      expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    });

    it.each(cases)("offers the complete participant list for %s", async (kind) => {
      Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:action-export") });
      Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
      const downloads = [];
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function capture() { downloads.push(this.download); });
      const client = clientFor(kind);
      render(<CollectiveActionsView actor={actor} client={client} alt={alt} lang={lang} />);
      const card = (await screen.findByRole("heading", { name: "Community action" })).closest("article");
      const summary = within(card).getByText(lang === "es" ? "Exportar participantes" : "Export participant list");
      fireEvent.click(summary);
      const exports = within(summary.closest("details"));
      expect(exports.getAllByRole("button")).toHaveLength(1);
      expect(exports.getByText(lang === "es"
        ? "Incluye firmas, asistentes y voluntarios. Hasta 10.000 personas por lista de participación."
        : "Includes signatures, attendees and volunteers. Up to 10,000 people per participation list.")).toBeInTheDocument();
      fireEvent.click(exports.getByRole("button", { name: lang === "es" ? "Todos los participantes" : "All participants" }));
      await waitFor(() => expect(downloads).toEqual(["collective-action-action-1-participants.csv"]));
      for (const participationKind of ["signature", "attendee", "volunteer"]) {
        expect(client.rpc).toHaveBeenCalledWith("request_digital_action_participant_export", expect.objectContaining({ p_action_id: "action-1", p_participation_kind: participationKind }));
      }
    });

    it("shows an empty result without downloading an empty participant file", async () => {
      Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn() });
      const client = clientFor("petition");
      const original = client.rpc.getMockImplementation();
      client.rpc.mockImplementation(async (name, args) => name === "request_digital_action_participant_export"
        ? { data: { actionId: "action-1", rows: [] }, error: null }
        : original(name, args));
      render(<CollectiveActionsView actor={actor} client={client} alt={alt} lang={lang} />);
      const summary = await screen.findByText(lang === "es" ? "Exportar participantes" : "Export participant list");
      fireEvent.click(summary);
      fireEvent.click(within(summary.closest("details")).getByRole("button"));
      expect((await screen.findByText(lang === "es" ? "Todavía nadie se ha unido a esta acción." : "Nobody has joined this action yet.")).closest('[aria-live="polite"]')).not.toBeNull();
      expect(URL.createObjectURL).not.toHaveBeenCalled();
    });

    it("does not download a partial list when one protected read fails and retries from the same control", async () => {
      Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:retried") });
      Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
      const client = clientFor("rally");
      const original = client.rpc.getMockImplementation();
      let fail = true;
      client.rpc.mockImplementation(async (name, args) => name === "request_digital_action_participant_export" && args.p_participation_kind === "attendee" && fail
        ? { data: null, error: { message: "export connection failed" } }
        : original(name, args));
      render(<CollectiveActionsView actor={actor} client={client} alt={alt} lang={lang} />);
      const summary = await screen.findByText(lang === "es" ? "Exportar participantes" : "Export participant list");
      fireEvent.click(summary);
      const button = within(summary.closest("details")).getByRole("button");
      fireEvent.click(button);
      expect((await screen.findByText(lang === "es"
        ? "No se pudo preparar la lista de participantes. No se descargó nada. Inténtelo de nuevo."
        : "The participant list could not be prepared. Nothing was downloaded. Try again.")).closest('[aria-live="polite"]')).not.toBeNull();
      expect(URL.createObjectURL).not.toHaveBeenCalled();
      fail = false;
      fireEvent.click(button);
      expect(await screen.findByText(lang === "es" ? "Se descargó la exportación protegida." : "Protected export downloaded.")).toBeInTheDocument();
      expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    });

    it.each(["42501", "54000"])("explains the protected export refusal %s without downloading", async (code) => {
      Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn() });
      const client = clientFor("rally");
      const original = client.rpc.getMockImplementation();
      client.rpc.mockImplementation(async (name, args) => name === "request_digital_action_participant_export"
        ? { data: null, error: { code } }
        : original(name, args));
      render(<CollectiveActionsView actor={actor} client={client} alt={alt} lang={lang} />);
      const summary = await screen.findByText(lang === "es" ? "Exportar participantes" : "Export participant list");
      fireEvent.click(summary);
      fireEvent.click(within(summary.closest("details")).getByRole("button"));
      const text = code === "42501"
        ? lang === "es" ? "Se requiere acceso de líder de campaña, Administrador/a o presidencia de campaña con inicio de sesión en dos pasos para exportar nombres." : "Campaign lead, Admin or campaign chair access with two-step sign-in is required to export names."
        : lang === "es" ? "Una lista de participación supera el límite de 10.000 personas por exportación. Contacte con quien sea Administrador/a de su organización." : "A participation list exceeds the 10,000-person export limit. Contact an Admin of your organization.";
      expect(await screen.findByText(text)).toBeInTheDocument();
      expect(URL.createObjectURL).not.toHaveBeenCalled();
    });

    it("ends the pending export when the account changes without downloading the previous account's people", async () => {
      Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn() });
      let settle;
      const client = clientFor("rally");
      const original = client.rpc.getMockImplementation();
      client.rpc.mockImplementation((name, args) => name === "request_digital_action_participant_export"
        ? new Promise((resolve) => { settle = resolve; })
        : original(name, args));
      const { rerender } = render(<CollectiveActionsView actor={actor} client={client} alt={alt} lang={lang} />);
      const summary = await screen.findByText(lang === "es" ? "Exportar participantes" : "Export participant list");
      fireEvent.click(summary);
      const button = within(summary.closest("details")).getByRole("button");
      expect(client.rpc.mock.calls.filter(([name]) => name === "request_digital_action_participant_export")).toHaveLength(0);
      fireEvent.click(button);
      expect(button).toHaveAttribute("aria-busy", "true");
      expect(button).toHaveTextContent(lang === "es" ? "Preparando exportación…" : "Preparing export…");
      fireEvent.click(button);
      expect(client.rpc.mock.calls.filter(([name]) => name === "request_digital_action_participant_export")).toHaveLength(1);
      rerender(<CollectiveActionsView actor={{ ...actor, userId: "another-account" }} client={clientFor("rally")} alt={alt} lang={lang} />);
      await screen.findByRole("heading", { name: "Community action" });
      await act(async () => { settle({ data: { actionId: "action-1", rows: [{ memberName: "Previous account participant" }] }, error: null }); });
      expect(URL.createObjectURL).not.toHaveBeenCalled();
      expect(screen.queryByText(lang === "es" ? "Se descargó la exportación protegida." : "Protected export downloaded.")).not.toBeInTheDocument();
      const nextSummary = screen.getByText(lang === "es" ? "Exportar participantes" : "Export participant list");
      if (!nextSummary.closest("details").open) fireEvent.click(nextSummary);
      expect(within(nextSummary.closest("details")).getByRole("button")).not.toHaveAttribute("aria-busy", "true");
    });

    it("clearly enters editing without saving and returns to creation after saving", async () => {
      const client = clientFor("petition");
      render(<CollectiveActionsView actor={actor} client={client} alt={alt} lang={lang} />);
      const card = (await screen.findByRole("heading", { name: "Community action" })).closest("article");
      const create = lang === "es" ? "Crear acción" : "Create action";
      expect(screen.getByRole("heading", { name: create })).toBeInTheDocument();
      fireEvent.click(within(card).getByRole("button", { name: lang === "es" ? "Editar" : "Edit" }));
      const heading = lang === "es" ? "Editar acción: Community action" : "Edit action: Community action";
      const form = screen.getByRole("heading", { name: heading }).closest("form");
      expect(screen.queryByRole("heading", { name: create })).not.toBeInTheDocument();
      expect(within(form).getByLabelText(lang === "es" ? "Título" : "Title")).toHaveValue("Community action");
      expect(client.rpc.mock.calls.some(([name]) => name === "save_digital_action")).toBe(false);
      const starts = within(form).getByLabelText(lang === "es" ? "Comienza" : "Starts");
      fireEvent.change(starts, { target: { value: "2099-03-08T02:30" } });
      fireEvent.submit(form);
      expect(client.rpc.mock.calls.some(([name]) => name === "save_digital_action")).toBe(false);
      fireEvent.change(starts, { target: { value: "2099-03-08T03:30" } });
      fireEvent.click(within(form).getByRole("button", { name: lang === "es" ? "Guardar acción" : "Save action" }));
      await screen.findByRole("heading", { name: create });
      expect(client.rpc).toHaveBeenCalledWith("save_digital_action", expect.objectContaining({ p_id: "action-1", p_title: "Community action", p_starts_at: "2099-03-08T07:30:00.000Z" }));
    });
  });
});

describe("participant export boundaries", () => {
  it("stops before another protected read or a download after the caller changes scope", async () => {
    let current = true;
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn() });
    const adapter = { exportParticipants: vi.fn(async () => {
      current = false;
      return { rows: [{ memberName: "Earlier account" }] };
    }) };
    await exportCollectiveActionParticipants(adapter, actor, "action-1", null, "en", () => current);
    expect(adapter.exportParticipants).toHaveBeenCalledTimes(1);
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it("rejects a missing list rather than silently omitting its participants", async () => {
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn() });
    const adapter = { exportParticipants: vi.fn(async () => ({})) };
    await expect(exportCollectiveActionParticipants(adapter, actor, "action-1", null, "en")).rejects.toThrow("export unavailable");
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it("checks scope again after the final list resolves", async () => {
    let current = true;
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn() });
    const adapter = { exportParticipants: vi.fn(async ({ participationKind }) => {
      if (participationKind === "volunteer") current = false;
      return { rows: [{ memberName: "Previous account participant" }] };
    }) };
    await exportCollectiveActionParticipants(adapter, actor, "action-1", null, "en", () => current);
    expect(adapter.exportParticipants).toHaveBeenCalledTimes(3);
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
});
