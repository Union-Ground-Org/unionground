import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PhotoEditor, PhotoPractice } from "../src/features/profilePhoto/PhotoEditor.jsx";
import { ProfilePhoto, ProfilePhotoProvider } from "../src/features/profilePhoto/ProfilePhoto.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { TodayView } from "../src/views/TodayView.jsx";
import { AppointmentsView } from "../src/views/AppointmentsView.jsx";
import { MessagesView } from "../src/views/MessagesView.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

const lineage = "00000000-0000-4000-a000-000000000001";
const token = "header." + btoa(JSON.stringify({ session_id: lineage })) + ".sig";
const writer = { userId: "me", session: async () => ({ user: { id: "me" }, access_token: token }) };
const oldPhoto = "data:image/jpeg;base64,/9j/AA==";
const nextPhoto = "data:image/jpeg;base64,/9j/Ag==";
const result = (photo, skipped = false) => ({ ok: true, json: async () => ({ ok: true, photo, skipped }) });
function Scope({ children, actor = "member", enabled = true, as = writer, chapter = "north", lang = "en" }) {
  return <LanguageProvider lang={lang}>
    <ProfilePhotoProvider member={{ id: "me", organizationId: "org", chapterId: chapter }} writer={as} actor={actor} lineage={lineage} enabled={enabled}>
      {children}
    </ProfilePhotoProvider>
  </LanguageProvider>;
}

function api(fn) {
  const mock = vi.fn(async (url, options) => fn(JSON.parse(options.body), url, options));
  vi.stubGlobal("fetch", mock);
  return mock;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("chapter profile photos", () => {
  it("reveals the correct steward on Home in Spanish and closes the larger view when the chapter changes", async () => {
    const request = api(({ chapterId }) => result(chapterId === "north" ? oldPhoto : null));
    const home = <TodayView data={{ ...fallbackData, chapterStewards: [
      { id: "rosa", name: "Rosa Díaz", roleLabel: "steward", contact: { conversation: true } },
    ] }} desktop onContactSteward={vi.fn()} onPlanAction={vi.fn()} />;
    const { rerender } = render(<Scope lang="es">{home}</Scope>);
    // Home's drag controls load as their own chunk, and that switch draws every card afresh (HomeBoard.jsx).
    // Click only once it is in place, or the click lands on a button the switch then replaces.
    await waitFor(() => expect(document.querySelector(".home-board__controls")).not.toBeNull(), { timeout: 5000 });
    const open = await screen.findByRole("button", { name: "Ampliar foto de Rosa Díaz" });
    expect(request).toHaveBeenCalledWith("/api/profile-photo", expect.objectContaining({
      method: "POST", cache: "no-store", redirect: "error", headers: expect.objectContaining({ Authorization: "Bearer " + token }),
      body: expect.any(String),
    }));
    expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({ action: "read", chapterId: "north", viewerId: "me", userId: "rosa" });
    fireEvent.click(open);
    expect(await screen.findByRole("img", { name: "Foto de Rosa Díaz" }, { timeout: 5000 })).toHaveAttribute("src", oldPhoto);
    rerender(<Scope chapter="south" lang="es">{home}</Scope>);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("RD")).toBeInTheDocument();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
    expect(screen.queryByRole("button", { name: /Ampliar foto/ })).not.toBeInTheDocument();
  });

  it("drops late reads after a role switch, refuses another session, and restores initials after an image error", async () => {
    let finish;
    const request = api(() => new Promise((resolve) => { finish = resolve; }));
    const avatar = <ProfilePhoto name="Rosa" userId="rosa">RD</ProfilePhoto>;
    const { rerender } = render(<Scope>{avatar}</Scope>);
    await waitFor(() => expect(request).toHaveBeenCalledOnce());
    request.mockResolvedValue(result(nextPhoto));
    rerender(<Scope actor="steward">{avatar}</Scope>);
    const button = await screen.findByRole("button");
    await act(async () => finish(result(oldPhoto)));
    expect(button.querySelector("img")).toHaveAttribute("src", nextPhoto);
    fireEvent.error(button.querySelector("img"));
    expect(screen.getByText("RD")).toBeVisible();
    const changed = { ...writer, session: async () => ({ user: { id: "me" }, access_token: "expired" }) };
    rerender(<Scope as={changed}><PhotoEditor /></Scope>);
    expect(await screen.findByRole("alert")).toHaveTextContent(/session or campaign changed/);
    rerender(<Scope enabled={false}><PhotoEditor />{avatar}</Scope>);
    expect(screen.queryByRole("button")).toBeNull();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("only sends a cropped JPEG, keeps the existing image and crop on failure, then replaces and removes it", async () => {
    const sent = [];
    const request = api((body) => {
      sent.push(body);
      if (body.action === "read") return result(oldPhoto);
      if (body.action === "remove") return result(null, true);
      if (body.action === "save" && sent.filter((row) => row.action === "save").length === 1) throw new Error("offline");
      return result(nextPhoto);
    });
    const mockUrl = vi.fn(() => "blob:local");
    const revoke = vi.fn();
    vi.stubGlobal("URL", class extends URL {
      static createObjectURL = mockUrl;
      static revokeObjectURL = revoke;
    });
    vi.stubGlobal("Image", class {
      naturalWidth = 1600;
      naturalHeight = 1200;
      decode = async () => {};
    });
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage, fillRect: vi.fn() });
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(nextPhoto);
    const { container } = render(<Scope><PhotoEditor /><ProfilePhoto self inline>Me</ProfilePhoto></Scope>);
    await screen.findByRole("button", { name: "Replace photo" });
    expect(screen.getByText(/up to 10 MB/)).toBeVisible();
    const upload = (file) => fireEvent.change(container.querySelector("input[type=file]"), { target: { files: [file] } });
    upload(new File(["bad"], "bad.svg", { type: "image/svg+xml" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/could not be read/);
    upload({ type: "image/jpeg", size: 11 * 1024 * 1024 });
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/too large/));
    expect(mockUrl).not.toHaveBeenCalled();
    upload(new File(["original"], "private.jpg", { type: "image/jpeg" }));
    const zoom = await screen.findByRole("slider", { name: "Zoom" });
    fireEvent.change(zoom, { target: { value: "200" } });
    fireEvent.change(screen.getByRole("slider", { name: "Vertical position" }), { target: { value: "100" } });
    expect(drawImage).toHaveBeenLastCalledWith(expect.anything(), 500, 600, 600, 600, 0, 0, 512, 512);
    expect(revoke).toHaveBeenCalledWith("blob:local");
    fireEvent.click(screen.getByRole("button", { name: "Save photo" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/offline.*Reconnect/);
    expect(container.querySelector("img")).toHaveAttribute("src", oldPhoto);
    expect(zoom.value).toBe("200");
    expect(sent[1]).toEqual({ action: "save", viewerId: "me", userId: "me", chapterId: "north", image: "/9j/Ag==" });
    // Leaving the tab clears access to saved photos. A fresh canvas mounts
    // when the tab returns: redraw the retained crop before sending it.
    drawImage.mockClear();
    fireEvent(document, new Event("visibilitychange"));
    await screen.findByRole("button", { name: "Save photo" });
    expect(drawImage).toHaveBeenLastCalledWith(expect.anything(), 500, 600, 600, 600, 0, 0, 512, 512);
    fireEvent.click(screen.getByRole("button", { name: "Save photo" }));
    await screen.findByText("Photo saved for this campaign.");
    expect(container.querySelector("img")).toHaveAttribute("src", nextPhoto);
    fireEvent.click(screen.getByRole("button", { name: "Remove photo" }));
    expect(screen.getByText(/Remove the photo for this campaign/)).toBeVisible();
    expect(request).toHaveBeenCalledTimes(4);
    fireEvent.click(screen.getByRole("button", { name: "Remove photo" }));
    await screen.findByText("Photo removed from this campaign.");
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("Me")).toBeVisible();
  });

  it("clears the editor and profile avatars when the access check refuses a removal", async () => {
    const request = api(() => result(oldPhoto));
    const { container } = render(<Scope><PhotoEditor /><ProfilePhoto self inline>Me</ProfilePhoto></Scope>);
    await screen.findByRole("button", { name: "Remove photo" });
    request.mockResolvedValue({ ok: false, json: async () => ({ ok: false, code: "scope" }) });
    fireEvent.click(screen.getByRole("button", { name: "Remove photo" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove photo" }));
    await screen.findByRole("button", { name: "Try again" });
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("Me")).toBeVisible();
  });

  it("remembers the steward's choice to skip while Settings still allows an upload", async () => {
    let skipped = false;
    api(({ action }) => {
      if (action === "skip") skipped = true;
      return result(null, skipped);
    });
    const { rerender } = render(<Scope><PhotoEditor invite /></Scope>);
    fireEvent.click(await screen.findByRole("button", { name: "Skip this step" }));
    await screen.findByText(/add a photo later/);
    rerender(<Scope><PhotoEditor key="again" invite /><PhotoEditor /></Scope>);
    await screen.findByRole("button", { name: "Add a photo" });
    expect(screen.queryByText(/Help workers recognize/)).toBeNull();
  });

  it("keeps a demo account's photo practice only and never calls the photo API", async () => {
    const fetch = api(() => result(null));
    render(<Scope enabled={false}><PhotoPractice /><PhotoEditor /></Scope>);
    const add = screen.getByRole("button", { name: "Add a photo" });
    fireEvent.click(add);
    expect(await screen.findByText(/Practice only\. Photos can't be saved on a shared demo account/)).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps initials in place of every avatar when photos are off", () => {
    render(<Scope enabled={false}><AppointmentsView data={{ member: { id: "me" }, appointments: [{ id: "a1", type: "meeting", startsAt: "2026-12-20T15:00:00Z", endsAt: "2026-12-20T15:30:00Z", stewardId: "s1", stewardName: "Rosa Diaz", status: "upcoming" }] }} /></Scope>);
    expect(screen.getAllByText("RD").length).toBeGreaterThan(0);
  });

  it("keeps a failed read off the steward desk while Settings offers the retry", async () => {
    api(() => ({ ok: false, status: 503, json: async () => ({ ok: false, code: "unavailable" }) }));
    const { container } = render(<Scope><PhotoEditor invite /></Scope>);
    await waitFor(() => expect(container.textContent).toBe(""));
    render(<Scope><PhotoEditor /></Scope>);
    expect(await screen.findByRole("button", { name: /Try again/ })).toBeTruthy();
  });

  it("does not turn a zoom into a booking selection", async () => {
    api(() => result(oldPhoto));
    render(<Scope><AppointmentsView data={{ member: { id: "me" }, appointments: [] }}
      api={{ stewards: async () => [{ id: "rosa", name: "Rosa Díaz" }] }} /></Scope>);
    fireEvent.click(screen.getByRole("button", { name: /Request a one-on-one/i }));
    const name = await screen.findByRole("button", { name: "Rosa Díaz" });
    fireEvent.click(await screen.findByRole("button", { name: /Enlarge photo of Rosa/ }));
    expect(name).toHaveAttribute("aria-pressed", "false");
    expect(await screen.findByRole("img", { name: "Photo of Rosa Díaz" })).toBeVisible();
  });

  it("clears a named peer's photo if access ends before enlargement", async () => {
    const request = api(() => result(oldPhoto));
    const peer = { id: "thread", peerName: "Rosa Díaz", peerInitials: "RD", messages: [], state: "open" };
    const data = { member: { id: "me" }, conversations: [], broadcasts: [], product: { spaces: [], documents: [] },
      peerContact: { available: true, conversations: [peer] } };
    const { container } = render(<Scope><MessagesView data={data} desktop peerContactApi={{}} onReadConversation={vi.fn()} /></Scope>);
    await waitFor(() => expect(container.querySelector("img")).toHaveAttribute("src", oldPhoto));
    expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({ action: "read", chapterId: "north", viewerId: "me", conversationId: "thread" });
    fireEvent.click(screen.getByText("Rosa Díaz"));
    request.mockResolvedValue({ ok: false, json: async () => ({ ok: false, code: "scope" }) });
    fireEvent.click(await screen.findByRole("button", { name: /Enlarge photo of Rosa/ }));
    await waitFor(() => expect(container.querySelector("img")).toBeNull());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    expect(screen.getAllByText("RD").length).toBeGreaterThan(0);
  });
});
