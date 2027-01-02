import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MessageEarlierVersions } from "../src/components/MessageEarlierVersions.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { listMessageRevisions, messageRevisionsFailure, offersEarlierVersions } from "../src/features/messaging/messageRevisions.js";

// #12666: the earlier versions of an edited staff message, on the web inbox and
// the steward desk (both render this component beside the message's time).

const staffReply = {
  id: "msg-staff",
  sender_kind: "steward",
  sender_name: "Avery Lee",
  body: "Your meeting is Thursday at 2 PM in room 4.",
  created_at: "2026-12-07T15:00:00Z",
  edited_at: "2026-12-07T16:30:00Z",
};

const twoVersions = [
  { revision: 1, body: "Your meeting is Tuesday.", replacedAt: "2026-12-07T15:10:00Z" },
  { revision: 2, body: "Your meeting is Thursday.", replacedAt: "2026-12-07T16:30:00Z" },
];

function show(message, api, lang = "en") {
  return render(
    <LanguageProvider lang={lang}>
      <MessageEarlierVersions message={message} api={api} timeZone="America/Los_Angeles" />
    </LanguageProvider>,
  );
}

describe("earlier versions of an edited staff message (#12666)", () => {
  it("opens a staff reply's two earlier versions, oldest first, each with its zone-labelled time", async () => {
    const api = { listMessageRevisions: vi.fn(async () => twoVersions) };
    show(staffReply, api);
    expect(screen.getByText("Edited")).toBeTruthy();
    expect(api.listMessageRevisions).not.toHaveBeenCalled();
    const toggle = screen.getByRole("button", { name: "Earlier versions" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(api.listMessageRevisions).toHaveBeenCalledWith("msg-staff");
    const panel = await screen.findByRole("region", { name: "Earlier versions of this message" });
    const items = await within(panel).findAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "Version 1, replaced Dec 7, 2026, 7:10 AM PSTYour meeting is Tuesday.",
      "Version 2, replaced Dec 7, 2026, 8:30 AM PSTYour meeting is Thursday.",
    ]);
    expect(screen.getByRole("button", { name: "Hide earlier versions" }).getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Hide earlier versions" }));
    expect(screen.queryByRole("region")).toBeNull();
    // Opening again reuses the read it already has.
    fireEvent.click(screen.getByRole("button", { name: "Earlier versions" }));
    expect(api.listMessageRevisions).toHaveBeenCalledTimes(1);
  });

  it("speaks Spanish on a Spanish screen", async () => {
    const api = { listMessageRevisions: vi.fn(async () => twoVersions.slice(0, 1)) };
    show(staffReply, api, "es");
    expect(screen.getByText("Editado")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Versiones anteriores" }));
    const panel = await screen.findByRole("region", { name: "Versiones anteriores de este mensaje" });
    expect(await within(panel).findByText(/^Versión 1, reemplazada el /u)).toBeTruthy();
  });

  it("names a shared chart that was edited instead of its code", async () => {
    const api = { listMessageRevisions: vi.fn(async () => [{ ...twoVersions[0], body: "[pulse-chart:0f6b4c1e-2a3d-4e5f-8a9b-0c1d2e3f4a5b]" }]) };
    const { container } = show(staffReply, api, "es");
    fireEvent.click(screen.getByRole("button"));
    expect(await screen.findByText("Gráfica compartida")).toBeTruthy();
    expect(container.textContent).not.toContain("pulse-chart");
  });

  it("marks a member's own edited message as edited but never offers its earlier versions", () => {
    const api = { listMessageRevisions: vi.fn() };
    show({ ...staffReply, id: "msg-own", sender_kind: "member" }, api);
    expect(screen.getByText("Edited")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(api.listMessageRevisions).not.toHaveBeenCalled();
  });

  it("shows nothing for a removed message or one never edited", () => {
    const api = { listMessageRevisions: vi.fn() };
    const { container, rerender } = show({ ...staffReply, redacted_at: "2026-12-08T10:00:00Z", body: "" }, api);
    expect(container.textContent).toBe("");
    rerender(<LanguageProvider lang="en"><MessageEarlierVersions message={{ ...staffReply, edited_at: null }} api={api} timeZone="UTC" /></LanguageProvider>);
    expect(container.textContent).toBe("");
    expect(api.listMessageRevisions).not.toHaveBeenCalled();
  });

  it("says why in place when the read is refused, never as an empty list", async () => {
    const stepUp = Object.assign(new Error("step-up required"), { code: "42501" });
    const api = { listMessageRevisions: vi.fn(async () => { throw stepUp; }) };
    show(staffReply, api);
    fireEvent.click(screen.getByRole("button", { name: "Earlier versions" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Sign in with your password to see earlier versions.");
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("says a message no longer readable is unavailable", async () => {
    const gone = Object.assign(new Error("message unavailable"), { code: "22023" });
    show(staffReply, { listMessageRevisions: vi.fn(async () => { throw gone; }) });
    fireEvent.click(screen.getByRole("button", { name: "Earlier versions" }));
    expect((await screen.findByRole("alert")).textContent).toBe("This message is no longer available, so its earlier versions can't be shown.");
  });

  it("offers a retry after a failed load and shows the versions once it succeeds", async () => {
    const listMessageRevisions = vi.fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(twoVersions);
    show(staffReply, { listMessageRevisions });
    fireEvent.click(screen.getByRole("button", { name: "Earlier versions" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Earlier versions could not be loaded.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(2));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says no earlier text was kept when the read answers with none", async () => {
    show(staffReply, { listMessageRevisions: vi.fn(async () => []) });
    fireEvent.click(screen.getByRole("button", { name: "Earlier versions" }));
    expect((await screen.findByRole("status")).textContent).toBe("No earlier text was kept for this message.");
  });

  it("offers no control where the screen has no read path (the demo desk)", () => {
    show(staffReply, {});
    expect(screen.getByText("Edited")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("the revisions read", () => {
  it("calls list_member_message_revisions and keeps the database's oldest-first order", async () => {
    const rpc = vi.fn(async () => ({ data: { revisions: twoVersions }, error: null }));
    await expect(listMessageRevisions({ rpc }, "msg-staff")).resolves.toEqual(twoVersions);
    expect(rpc).toHaveBeenCalledWith("list_member_message_revisions", { p_message_id: "msg-staff" });
  });

  it("passes a refusal through and names its cause", async () => {
    const error = { code: "42501", message: "step-up required" };
    await expect(listMessageRevisions({ rpc: async () => ({ data: null, error }) }, "m")).rejects.toBe(error);
    expect(messageRevisionsFailure(error)).toBe("stepUp");
    expect(messageRevisionsFailure({ code: "42501", message: "authentication required" })).toBe("signIn");
    expect(messageRevisionsFailure({ code: "22023", message: "message unavailable" })).toBe("unavailable");
    expect(messageRevisionsFailure({ code: "42501", message: "other" })).toBe("failed");
    expect(messageRevisionsFailure(new TypeError("Failed to fetch"))).toBe("failed");
  });

  it("offers versions only for an edited, unremoved message written as staff", () => {
    expect(offersEarlierVersions(staffReply)).toBe(true);
    expect(offersEarlierVersions({ ...staffReply, sender_kind: "member" })).toBe(false);
    expect(offersEarlierVersions({ ...staffReply, edited_at: null })).toBe(false);
    expect(offersEarlierVersions({ ...staffReply, redacted_at: "2026-12-08T10:00:00Z" })).toBe(false);
    expect(offersEarlierVersions({ ...staffReply, practice: true })).toBe(false);
    expect(offersEarlierVersions({ id: "n", senderKind: "steward", editedAt: "2026-12-07T16:30:00Z" })).toBe(true);
  });
});
