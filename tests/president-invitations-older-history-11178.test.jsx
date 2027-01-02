// BUG-UG-DEMO-WEB-APP-HISTORY-PARITY-20261201 (#11178): the website
// President invitations card read the newest 50 invitations per chapter and
// could go no further, while the phone loads 50 and then up to the server's
// 100 per chapter, as the website's Admin desk does. The card now offers the
// same Load older step, keeps its list when that read fails, and says where
// the history stops.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PresidentInvitations } from "../src/components/PresidentInvitations.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { presidentInvitationsScope } from "../src/lib/presidentInvitationScope.js";

const chapters = [{ id: "chapter-a", name: "Chapter A" }, { id: "chapter-b", name: "Chapter B" }];
const history = (count) => Array.from({ length: count }, (_, index) => ({
  id: `invitation-${index}`, fullName: `Invitee ${index}`, normalizedEmail: `invitee-${index}@example.test`,
  chapterId: "chapter-a", chapterName: "Chapter A", status: index % 2 ? "accepted" : "revoked",
}));

// The full list and its pager live on the invitations page; the overview shows
// a summary since December 10, 2026 (#12882).
beforeEach(() => { window.history.replaceState({}, "", "/m/vp/invitations"); });
afterEach(() => { cleanup(); window.history.replaceState({}, "", "/"); });

// Pending rows the server always returns, whatever the history cap: ordered
// after the capped history because they are older.
const pending = Array.from({ length: 6 }, (_, index) => ({
  id: `pending-${index}`, fullName: `Pending ${index}`, normalizedEmail: `pending-${index}@example.test`,
  chapterId: "chapter-a", chapterName: "Chapter A", status: "pending",
}));

async function start({ lang = "en", first = 50, older = 100, olderFails = false, extra = [], live = false } = {}) {
  const load = vi.fn(async ({ limit } = {}) => {
    if (limit === 100 && olderFails) throw olderFails === true ? new Error("timeout") : olderFails;
    return { chapters, items: [...history(limit === 100 ? older : first), ...extra] };
  });
  // live: the signed-in desk, where pending rows carry Resend and Revoke.
  const api = live
    ? { load, inviteMember: vi.fn(), resendInvitation: vi.fn().mockResolvedValue({}), revokeInvitation: vi.fn().mockResolvedValue({}) }
    : { load, sendingUnavailable: true };
  render(<LanguageProvider lang={lang}>
    <WorkspacePages view="vp" hat="vp" location="/m/vp/invitations" navigate={vi.fn()} menu={false}><PresidentInvitations api={api} /></WorkspacePages>
  </LanguageProvider>);
  const region = await screen.findByRole("region", { name: lang === "en" ? "Invite a worker" : "Invitar a un trabajador" });
  await waitFor(() => expect(region.querySelectorAll(".xus-row").length).toBeGreaterThan(0));
  return { load, region };
}

const COPY = {
  en: { older: "Load older invitations", failed: "Older invitations didn’t load. Try again.", limit: "History shows up to 100 recent invitations per campaign.", next: "Next" },
  es: { older: "Cargar invitaciones anteriores", failed: "No se cargaron las invitaciones anteriores. Inténtalo de nuevo.", limit: "El historial muestra hasta 100 invitaciones recientes por campaña.", next: "Siguiente" },
};

describe.each(["en", "es"])("President invitations older history (%s)", (lang) => {
  const copy = COPY[lang];

  it.each([40, 0])("pages only the selected chapter when %i members survive the first-page role filter", async (members) => {
    const rows = history(100).map((item, index) => ({
      ...item, kind: "provision", initialRole: index < members || index === 50 ? null : "steward",
    }));
    const load = vi.fn(async ({ limit }) => presidentInvitationsScope({
      chapters: [...chapters.map((chapter) => ({ ...chapter, presides: true })), { id: "other", name: "Advised only", presides: false }],
      items: [
        ...rows.slice(0, limit),
        { ...rows[0], id: "short", chapterId: "chapter-b", initialRole: null, fullName: "Short list" },
        { ...rows[0], id: "other", chapterId: "other", initialRole: null, fullName: "Other campaign" },
      ],
    }));
    const { container } = render(<LanguageProvider lang={lang}>
      <WorkspacePages view="vp" hat="vp" location="/m/vp/invitations" navigate={vi.fn()} menu={false}>
        <PresidentInvitations api={{ load }} />
      </WorkspacePages>
    </LanguageProvider>);
    const picker = (await screen.findByRole("option", { name: "Chapter A" })).parentElement;
    expect(screen.queryByText("Advised only")).not.toBeInTheDocument();
    expect(container.querySelector("#vp-invitations-status")).toHaveTextContent(
      lang === "en" ? `Showing ${members} invitations for Chapter A.` : `Se muestran ${members} invitaciones de Chapter A.`);
    expect(screen.queryByText("Invitee 50")).not.toBeInTheDocument();
    fireEvent.change(picker, { target: { value: "chapter-b" } });
    expect(screen.getByText("Short list")).toBeVisible();
    expect(screen.queryByRole("button", { name: copy.older })).not.toBeInTheDocument();
    fireEvent.change(picker, { target: { value: "chapter-a" } });
    fireEvent.click(screen.getByRole("button", { name: copy.older }));
    expect(await screen.findByText(copy.limit)).toBeVisible();
    expect(load.mock.calls.map(([options]) => options.limit)).toEqual([50, 100]);
    expect(screen.queryByRole("button", { name: copy.older })).not.toBeInTheDocument();
    for (let page = 0; page < Math.floor(members / 6); page += 1) {
      fireEvent.click(within(screen.getByRole("navigation")).getByRole("button", { name: copy.next }));
    }
    expect(screen.getByText("Invitee 50")).toBeVisible();
    expect(screen.queryByText("Invitee 40")).not.toBeInTheDocument();
    expect(screen.queryByText("Invitee 51")).not.toBeInTheDocument();
    fireEvent.change(picker, { target: { value: "chapter-b" } });
    expect(screen.queryByText(copy.limit)).not.toBeInTheDocument();
  });

  it("asks for the newest 50, then loads up to 100 and says where the history stops", async () => {
    const { load, region } = await start({ lang });
    expect(load).toHaveBeenLastCalledWith({ limit: 50 });
    expect(within(region).queryByText(copy.limit)).not.toBeInTheDocument();
    fireEvent.click(within(region).getByRole("button", { name: copy.older }));
    await waitFor(() => expect(load).toHaveBeenLastCalledWith({ limit: 100 }));
    await waitFor(() => expect(within(region).getByText(copy.limit)).toBeInTheDocument());
    expect(within(region).queryByRole("button", { name: copy.older })).not.toBeInTheDocument();
    // The oldest of the 100 rows is reachable through the pager: 17 pages of six.
    const next = within(within(region).getByRole("navigation")).getByRole("button", { name: copy.next });
    for (let click = 0; click < 16; click += 1) fireEvent.click(next);
    expect(next).toBeDisabled();
    expect(within(region).getByText("Invitee 99")).toBeVisible();
  });

  it("keeps the list it has when the older read fails, and can try again", async () => {
    const { load, region } = await start({ lang, olderFails: true });
    fireEvent.click(within(region).getByRole("button", { name: copy.older }));
    await waitFor(() => expect(within(region).getByRole("alert")).toHaveTextContent(copy.failed));
    expect(within(region).getByText("Invitee 0")).toBeVisible();
    expect(within(region).getByRole("button", { name: copy.older })).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(2);
  });
});

it("offers no older step when the chapter's history fits in the first read", async () => {
  const { region } = await start({ first: 12 });
  expect(within(region).queryByRole("button", { name: "Load older invitations" })).not.toBeInTheDocument();
});

it("shows no limit note when the longer read holds fewer than 100", async () => {
  const { region } = await start({ older: 70 });
  fireEvent.click(within(region).getByRole("button", { name: "Load older invitations" }));
  await waitFor(() => expect(within(region).queryByRole("button", { name: "Load older invitations" })).not.toBeInTheDocument());
  expect(within(region).queryByText("History shows up to 100 recent invitations per campaign.")).not.toBeInTheDocument();
});

// #12179 read: older history and the always-kept pending rows land throughout
// the list, so expanding from a later page must start again at page one, say
// so, and then list every row exactly once.
it("restarts at page one after loading older rows from a later page, and lists each row once", async () => {
  const { region } = await start({ extra: pending });
  const pager = () => within(within(region).getByRole("navigation")).getByRole("button", { name: "Next" });
  for (let click = 0; click < 9; click += 1) fireEvent.click(pager());
  expect(within(region).getByText("Pending 5")).toBeVisible();
  fireEvent.click(within(region).getByRole("button", { name: "Load older invitations" }));
  await waitFor(() => expect(within(region).getByText("Older invitations loaded. The list starts again at the first page.")).toBeInTheDocument());
  expect(within(region).getByText("Invitee 0")).toBeVisible();
  expect(within(within(region).getByRole("navigation")).getByRole("button", { name: "Previous" })).toBeDisabled();
  const seen = [];
  const read = () => seen.push(...[...region.querySelectorAll(".xus-row strong")].map((node) => node.textContent));
  read();
  for (let click = 0; click < 17 && !pager().disabled; click += 1) { fireEvent.click(pager()); read(); }
  expect(pager()).toBeDisabled();
  expect(seen).toHaveLength(106);
  expect(new Set(seen).size).toBe(106);
});

// #12179 read: a refusal on the older read means access was withdrawn; the
// card drops names, emails and actions as the ordinary read does.
it("clears the list and its actions when the older read is refused", async () => {
  // One pending row, so it (first, with its actions) and Invitee 0 (revoked)
  // are both on the first page before the refusal.
  const { region } = await start({ live: true, extra: [pending[0]], olderFails: Object.assign(new Error("permission denied"), { code: "42501" }) });
  for (const text of ["Pending 0", "pending-0@example.test", "Invitee 0", "invitee-0@example.test"]) {
    expect(within(region).getByText(text)).toBeVisible();
  }
  expect(within(region).getByRole("button", { name: "Resend" })).toBeInTheDocument();
  expect(within(region).getByRole("button", { name: "Revoke invitation" })).toBeInTheDocument();
  fireEvent.click(within(region).getByRole("button", { name: "Load older invitations" }));
  await waitFor(() => expect(screen.queryByText("Pending 0")).not.toBeInTheDocument());
  for (const text of ["pending-0@example.test", "Invitee 0", "invitee-0@example.test"]) {
    expect(screen.queryByText(text)).not.toBeInTheDocument();
  }
  expect(screen.queryByRole("button", { name: "Resend" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Revoke invitation" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Load older invitations" })).not.toBeInTheDocument();
  // A refusal is not a transient failure: no try-again message.
  expect(screen.queryByText("Older invitations didn’t load. Try again.")).not.toBeInTheDocument();
});
