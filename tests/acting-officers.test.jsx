import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { ActingOfficers } from "../src/components/ActingOfficers.jsx";
import { chapterLeadershipApiFor } from "../src/lib/chapterLeadershipApi.js";
import { directoryRoleApi } from "../src/lib/directoryRoleApi.js";

afterEach(cleanup);
const chapterId = "north";
const officer = { name: "Taylor", id: "one", role: "vp", zone: "America/Chicago", version: "original", today: "2026-03-08" };
const member = { userId: "two", fullName: "Alex" };
const term = { id: "term", role: "vp", name: "Alex", officer: "Taylor", from: "2026-03-08", through: "2026-03-09", active: true, zone: officer.zone };
const result = (terms = [], officers = [officer]) => ({ data: { chapterId, officers, terms } });

it("explains lasting powers, keeps both dates after a refusal and retries the reviewed scope", async () => {
  const rpc = vi.fn().mockResolvedValueOnce(result())
    .mockResolvedValueOnce({ error: { message: "overlapping term", hint: "overlap" } })
    .mockResolvedValueOnce({ data: { id: term.id } }).mockResolvedValueOnce(result([term]))
    .mockResolvedValueOnce({ data: { id: term.id } }).mockResolvedValueOnce(result());
  render(<LanguageProvider lang="en"><ActingOfficers chapterId={chapterId} member={member} manage api={directoryRoleApi({ rpc })} /></LanguageProvider>);
  const select = await screen.findByRole("combobox");
  fireEvent.change(select, { target: { value: select.options[1].value } });
  fireEvent.change(screen.getByLabelText(/First day/), { target: { value: term.from } });
  fireEvent.change(screen.getByLabelText(/Last day/), { target: { value: term.through } });
  const click = async name => fireEvent.click(await screen.findByRole("button", { name }));
  const confirm = async name => fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name }));
  await click("Name acting officer");
  expect(within(screen.getByRole("dialog")).getByText(/outlast/)).toBeTruthy();
  await confirm("Name acting officer");
  expect((await screen.findByRole("alert")).textContent).toMatch(/overlap/);
  expect(screen.getByLabelText(/First day/).value).toBe(term.from);
  expect(screen.getByLabelText(/Last day/).value).toBe(term.through);
  await click("Retry");
  await confirm("Name acting officer");
  await click(/End coverage/);
  await confirm("End coverage");
  expect(rpc.mock.calls[1]).toEqual(["name_acting_officer", {
    p_user_id: member.userId, p_chapter_id: chapterId, p_role: "vp", p_officer_id: officer.id,
    p_version: officer.version, p_start: term.from, p_through: term.through,
  }]);
  expect(rpc.mock.calls[2]).toEqual(rpc.mock.calls[1]);
  expect(rpc.mock.calls[4]).toEqual(["end_acting_officer", { p_chapter_id: chapterId, p_id: term.id }]);
});

it.each(["en", "es"])("retries the officer list without submitting the appointment (%s)", async lang => {
  const es = lang === "es";
  const retry = es ? "Reintentar" : "Retry";
  const rpc = vi.fn().mockResolvedValueOnce(result())
    .mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockResolvedValueOnce({ data: null, error: { code: "PGRST202" }, status: 500 })
    .mockResolvedValueOnce({ data: null, error: { code: "42883" }, status: 500 })
    .mockResolvedValueOnce(result([term]));
  render(<LanguageProvider lang={lang}><ActingOfficers chapterId={chapterId} member={member} manage api={directoryRoleApi({ rpc })} /></LanguageProvider>);
  const select = await screen.findByRole("combobox");
  // The officer's clock is named by its place, never "America/Chicago".
  expect(select.options[1].textContent).toContain(es ? "Chicago — hora central" : "Chicago — Central Time");
  const choice = select.options[1].value;
  fireEvent.change(select, { target: { value: choice } });
  const first = es ? /Primer día/ : /First day/;
  const last = es ? /Último día/ : /Last day/;
  fireEvent.change(screen.getByLabelText(first), { target: { value: term.from } });
  fireEvent.change(screen.getByLabelText(last), { target: { value: term.through } });
  fireEvent.click(screen.getByRole("button", { name: es ? "Actualizar cargos" : "Refresh officers" }));
  expect((await screen.findByRole("alert")).textContent).toContain(es ? "conexión" : "connection");
  fireEvent.click(screen.getByRole("button", { name: retry }));
  for (const code of ["PGRST202", "42883"]) {
    const alert = await screen.findByRole("alert");
    expect(alert.textContent, code).toBe(es ? "Esta función no está disponible temporalmente. Vuelve a intentarlo más tarde." : "This feature is temporarily unavailable. Try again later.");
    expect(screen.queryByRole("combobox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: retry }));
  }
  expect((await screen.findByRole("combobox")).value).toBe(choice);
  expect(screen.getByLabelText(first).value).toBe(term.from);
  expect(screen.getByLabelText(last).value).toBe(term.through);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(rpc.mock.calls).toEqual(Array(5).fill(["list_acting_officers", { p_chapter_id: chapterId, p_manage: true }]));
});

it("retries an early end against the same appointment, not a new grant", async () => {
  const rpc = vi.fn().mockResolvedValueOnce(result([term]))
    .mockResolvedValueOnce({ error: { code: "42501", message: "role changed" } })
    .mockResolvedValueOnce({ data: { id: term.id } }).mockResolvedValueOnce(result());
  render(<LanguageProvider lang="en"><ActingOfficers chapterId={chapterId} member={member} manage api={directoryRoleApi({ rpc })} /></LanguageProvider>);
  for (const name of [/End coverage · Alex/, /Retry · Alex/]) {
    fireEvent.click(await screen.findByRole("button", { name }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "End coverage" }));
  }
  expect(await screen.findByText("Coverage updated.")).toBeTruthy();
  expect(rpc.mock.calls[2]).toEqual(rpc.mock.calls[1]);
  expect(rpc.mock.calls[2][0]).toBe("end_acting_officer");
});

it("reads only public chapter coverage for members and offers a retry after a failed read", async () => {
  const rpc = vi.fn().mockResolvedValueOnce({ error: { code: "57014" } })
    .mockResolvedValueOnce({ error: { code: "42501" } })
    .mockResolvedValueOnce(result([{ ...term, id: null, officer: null }], []));
  render(<LanguageProvider lang="en"><ActingOfficers chapterId={chapterId} api={chapterLeadershipApiFor({ rpc })} /></LanguageProvider>);
  fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
  await screen.findByText(/Check your campaign access/);
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText(/Acting · Campaign chair · Alex/)).toBeTruthy();
  expect(rpc).toHaveBeenCalledWith("list_acting_officers", { p_chapter_id: chapterId, p_manage: false });
  expect(screen.queryByRole("button")).toBeNull();
});

it.each(["PGRST202", "42883"])("shows no card while the database has no acting officers yet (%s)", async code => {
  for (const manage of [true, false]) {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { code } });
    const api = manage ? directoryRoleApi({ rpc }) : chapterLeadershipApiFor({ rpc });
    const view = render(<LanguageProvider lang="en"><ActingOfficers chapterId={chapterId} member={member} manage={manage} api={api} /></LanguageProvider>);
    expect(view.container).toBeEmptyDOMElement();
    await act(async () => {});
    expect(rpc).toHaveBeenCalledOnce();
    expect(view.container).toBeEmptyDOMElement();
    // The next look at the page asks again, so the card arrives without a release.
    rpc.mockResolvedValue(result([term]));
    fireEvent.focus(window);
    expect(await screen.findByText(/Acting · Campaign chair · Alex/)).toBeInTheDocument();
    view.unmount();
  }
});

it("keeps a namesake or a missing member from being confirmed", async () => {
  const api = { actingOfficers: async () => result([], [officer, { ...officer, id: "other" }]).data };
  render(<LanguageProvider lang="en"><ActingOfficers chapterId={chapterId} member={member} manage api={api} /></LanguageProvider>);
  const select = await screen.findByRole("combobox");
  fireEvent.change(select, { target: { value: select.options[1].value } });
  expect(screen.getByText(/matches more than one officer/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Name acting officer" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});
