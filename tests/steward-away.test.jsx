import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { StewardAway } from "../src/features/caseNotes/StewardAway.jsx";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const desk = { periods: [], candidates: [{ id: "b", name: "Jordan" }], dates: [] };
const show = (rpc, staff = true, lang = "en") => render(<LanguageProvider lang={lang}>
  <StewardAway client={{ rpc }} chapter="a" zone="America/Chicago" staff={staff} />
</LanguageProvider>);

it.each(["en", "es"])("retries the coverage read without submitting the request (%s)", async lang => {
  const es = lang === "es";
  const retry = es ? "Reintentar" : "Retry";
  const rpc = vi.fn().mockResolvedValueOnce({ data: desk })
    .mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockResolvedValueOnce({ data: null, error: { code: "PGRST202" }, status: 500 })
    .mockResolvedValueOnce({ data: null, error: { code: "42883" }, status: 500 })
    .mockResolvedValueOnce({ data: desk });
  show(rpc, true, lang);
  const fields = [[es ? /Desde/ : /Away from/, "2030-03-09T12:00"], [es ? /Regreso/ : /Return at/, "2030-03-11T12:00"],
    [es ? /Nota opcional/ : /Optional note/, "Call first"]];
  fireEvent.change(await screen.findByRole("combobox"), { target: { value: "b" } });
  for (const [label, value] of fields) fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fireEvent.click(screen.getByRole("button", { name: es ? "Actualizar cobertura" : "Refresh coverage" }));
  expect((await screen.findByRole("alert")).textContent).toContain(es ? "conexión" : "connection");
  fireEvent.click(screen.getByRole("button", { name: retry }));
  for (const code of ["PGRST202", "42883"]) {
    const alert = await screen.findByRole("alert");
    expect(alert.textContent, code).toBe(es ? "Esta función no está disponible temporalmente. Vuelve a intentarlo más tarde." : "This feature is temporarily unavailable. Try again later.");
    expect(screen.queryByRole("combobox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: retry }));
  }
  expect((await screen.findByRole("combobox")).value).toBe("b");
  for (const [label, value] of fields) expect(screen.getByLabelText(label).value).toBe(value);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(rpc.mock.calls).toEqual(Array(5).fill(["get_steward_away", { p_chapter: "a", p_staff: true }]));
});

it.each(["PGRST202", "42883"])("shows no coverage card while the database has no coverage yet (%s)", async code => {
  for (const staff of [true, false]) {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { code } });
    const view = show(rpc, staff);
    expect(view.container).toBeEmptyDOMElement();
    await act(async () => {});
    expect(rpc).toHaveBeenCalledOnce();
    expect(view.container).toBeEmptyDOMElement();
    view.unmount();
  }
});

it.each([true, false])("says so when the first coverage read fails or never answers (Steward: %s)", async staff => {
  vi.useFakeTimers();
  const rpc = vi.fn().mockResolvedValueOnce({ data: null, error: { code: "57014" } }).mockReturnValue(new Promise(() => {}));
  const failed = show(rpc, staff);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(screen.getByRole("alert")).toHaveTextContent("Coverage did not load");
  expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  failed.unmount();
  show(rpc, staff);
  await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
  expect(screen.getByRole("alert")).toHaveTextContent("Coverage did not load");
});

it("keeps the request and converts the entered group clock on retry", async () => {
  const rpc = vi.fn().mockResolvedValue({ data: desk }).mockResolvedValueOnce({ data: desk })
    .mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ error: { code: "PGRST202" } })
    .mockResolvedValueOnce({ data: desk }).mockResolvedValueOnce({ data: "accepted-request" });
  show(rpc);
  fireEvent.change(await screen.findByLabelText("Covering committee member"), { target: { value: "b" } });
  fireEvent.change(screen.getByLabelText(/Away from/), { target: { value: "2030-03-09T12:00" } });
  fireEvent.change(screen.getByLabelText(/Return at/), { target: { value: "2030-03-11T12:00" } });
  fireEvent.change(screen.getByLabelText(/Optional note/), { target: { value: "Call first" } });
  fireEvent.click(screen.getByText("Request coverage"));
  await screen.findByText(/Could not confirm the save/);
  fireEvent.click(screen.getByText("Refresh coverage"));
  await screen.findByText(/temporarily unavailable/);
  fireEvent.click(screen.getByText("Retry"));
  await screen.findByText(/Could not confirm the save/);
  expect(rpc.mock.calls.slice(2)).toEqual(Array(2).fill(["get_steward_away", { p_chapter: "a", p_staff: true }]));
  fireEvent.click(screen.getByText("Retry"));
  await screen.findByText("Coverage details saved.");
  expect(rpc.mock.calls[4]).toEqual(rpc.mock.calls[1]);
  expect(rpc.mock.calls[4]).toEqual(["save_steward_away", {
    p_chapter: "a", p_action: "request", p_id: null, p_cover: "b", p_note: "Call first",
    p_start: "2030-03-09T18:00:00.000Z", p_end: "2030-03-11T17:00:00.000Z",
  }]);
  expect(screen.getByLabelText(/Optional note/).value).toBe("");
});

it("shows a date with no case link and lets the recipient respond to an invitation", async () => {
  const row = { id: "x", mine: false, steward: "Sam", cover: "Jordan", status: "pending", start: "2030-01-01T09:00:00Z", end: "2030-01-02T09:00:00Z" };
  const rpc = vi.fn().mockResolvedValue({ data: { ...desk, periods: [row], dates: ["2030-01-01"] } });
  show(rpc);
  fireEvent.click(await screen.findByText("Accept coverage"));
  await waitFor(() => expect(rpc).toHaveBeenCalledWith("save_steward_away", { p_chapter: "a", p_action: "accept", p_id: "x" }));
  expect(screen.getByRole("listitem").textContent).toContain("2030");
  expect(screen.queryByRole("link")).toBeNull();
});

it.each([true, false])("can cancel a period when the other Steward becomes unavailable (mine: %s)", async mine => {
  const row = { id: "held", mine, status: "unavailable", active: false, start: "2030-01-01T09:00:00Z", end: "2030-01-02T09:00:00Z" };
  const rpc = vi.fn().mockResolvedValueOnce({ data: { periods: [row], dates: [], candidates: [] } })
    .mockResolvedValueOnce({ data: "cancelled" }).mockResolvedValue({ data: desk });
  show(rpc);
  await screen.findByText(/Coverage unavailable/);
  expect(screen.queryByText("Accept coverage")).toBeNull();
  fireEvent.click(screen.getByText("Cancel coverage"));
  await screen.findByText("Coverage details saved.");
  expect(rpc).toHaveBeenCalledWith("save_steward_away", { p_chapter: "a", p_action: "cancel", p_id: "held" });
  expect(screen.queryByText(/Coverage unavailable/)).toBeNull();
});

it.each(["en", "es"])("follows coverage on one open member panel, including failed refresh and retry (%s)", async lang => {
  vi.useFakeTimers();
  const tick = ms => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const empty = { data: { periods: [] } };
  const active = seconds => ({ data: { periods: [{
    cover: "Jordan", steward: "Sam", end: new Date(Date.now() + seconds * 1000).toISOString(),
  }] } });
  const rpc = vi.fn().mockResolvedValue(empty).mockResolvedValueOnce(empty).mockResolvedValueOnce(empty)
    .mockImplementationOnce(() => active(600)).mockResolvedValueOnce(empty)
    .mockRejectedValueOnce(new Error("offline")).mockImplementationOnce(() => active(10));
  const view = show(rpc, false, lang);
  await tick(0);
  await tick(60_000);
  await tick(59_999);
  expect(view.container).toBeEmptyDOMElement();
  expect(rpc).toHaveBeenCalledTimes(2);
  await tick(1);
  expect(view.container).toHaveTextContent(lang === "es" ? "Jordan cubre a Sam" : "Jordan is covering for Sam");
  await tick(60_000); // Cancelled before the scheduled return.
  expect(view.container).toBeEmptyDOMElement();
  await tick(60_000);
  expect(screen.getByRole("alert")).toHaveTextContent(lang === "es" ? "No se pudo cargar la cobertura" : "Coverage did not load");
  fireEvent.click(screen.getByRole("button", { name: lang === "es" ? "Reintentar" : "Retry" }));
  await tick(0);
  expect(view.container).toHaveTextContent("Jordan");
  expect(screen.queryByRole("alert")).toBeNull();
  await tick(10_100);
  expect(view.container).toBeEmptyDOMElement();
  view.unmount();
  await tick(60_000);
  expect(rpc).toHaveBeenCalledTimes(7);
  for (const call of rpc.mock.calls) expect(call).toEqual(["get_steward_away", { p_chapter: "a", p_staff: false }]);
});

it("expires coverage even during a slow member recheck and ignores its late response", async () => {
  vi.useFakeTimers();
  const tick = ms => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const active = { data: { periods: [{
    cover: "Jordan", steward: "Sam", end: new Date(Date.now() + 65_000).toISOString(),
  }] } };
  const slow = Promise.withResolvers();
  const rpc = vi.fn().mockResolvedValueOnce(active).mockReturnValueOnce(slow.promise)
    .mockResolvedValue({ data: { periods: [] } });
  const view = show(rpc, false);
  await tick(0);
  await tick(60_000);
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(view.container).toHaveTextContent("Jordan");
  await tick(5_100);
  expect(view.container).toBeEmptyDOMElement();
  await act(async () => { slow.resolve(active); });
  expect(view.container).toBeEmptyDOMElement();
});

it("shows members the names in Spanish without staff controls or notes", async () => {
  const rpc = vi.fn().mockResolvedValue({ data: { periods: [{ cover: "Jordan", steward: "Sam", note: "Private", end: "2030-05-08T10:00:00Z" }] } });
  show(rpc, false, "es");
  await screen.findByText(/Jordan cubre a Sam/);
  expect(rpc).toHaveBeenCalledWith("get_steward_away", { p_chapter: "a", p_staff: false });
  expect(screen.queryByText("Private")).toBeNull();
  expect(screen.queryByRole("combobox")).toBeNull();
});

it("offers retry after a failed read, and explains an unavailable backup without erasing the form", async () => {
  const rpc = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ error: { code: "42501" } })
    .mockResolvedValueOnce({ data: desk }).mockResolvedValueOnce({ error: { message: "away_overlap" } });
  show(rpc);
  fireEvent.click(await screen.findByText("Retry"));
  await screen.findByText(/Check your campaign and two-step sign-in/);
  fireEvent.click(screen.getByText("Retry"));
  fireEvent.click(await screen.findByText("Request coverage"));
  expect(screen.getByRole("alert").textContent).toContain("another campaign");
  fireEvent.change(screen.getByLabelText("Covering committee member"), { target: { value: "b" } });
  fireEvent.click(screen.getByText("Request coverage"));
  expect(screen.getByRole("alert").textContent).toContain("Check both times");
  fireEvent.change(screen.getByLabelText(/Away from/), { target: { value: "2030-06-12T09:00" } });
  fireEvent.change(screen.getByLabelText(/Return at/), { target: { value: "2030-06-15T18:00" } });
  fireEvent.click(screen.getByText("Request coverage"));
  expect((await screen.findByRole("alert")).textContent).toContain("conflicting coverage");
  expect(screen.getByLabelText(/Away from/).value).toBe("2030-06-12T09:00");
});

// #16747: the read at the end of a period is refused while a request is out. Its
// words are gone with the page, so nothing may offer to send them again.
it.each(["en", "es"])("offers no retry of a request whose words were dropped by a refusal (%s)", async lang => {
  // The period ends when the test says so, not after so many real milliseconds.
  vi.useFakeTimers();
  const pass = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const save = Promise.withResolvers();
  let refused = false;
  const period = { id: "p1", party: "Sam", start: new Date(Date.now() - 3_600_000).toISOString(), end: new Date(Date.now() + 60_000).toISOString(), status: "accepted", active: true, mine: true, note: "" };
  const rpc = vi.fn(async name => {
    if (name === "save_steward_away") return save.promise;
    if (refused) return { data: null, error: { code: "42501", message: "away_scope" } };
    return { data: { ...desk, periods: rpc.mock.calls.length === 1 ? [period] : [] } };
  });
  show(rpc, true, lang);
  await pass();
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "b" } });
  for (const [name, value] of [["start", "2030-03-09T12:00"], ["end", "2030-03-11T12:00"], ["note", "Call first"]]) {
    fireEvent.change(document.querySelector(`[name=${name}]`), { target: { value } });
  }
  fireEvent.submit(document.querySelector("form"));
  await pass();
  expect(rpc).toHaveBeenCalledWith("save_steward_away", expect.anything());
  refused = true;
  await pass(61_000);
  expect(screen.queryByRole("combobox")).toBeNull();
  await act(async () => { save.reject(new TypeError("Failed to fetch")); });
  await pass();
  refused = false;
  fireEvent.click(screen.getByRole("button", { name: lang === "es" ? "Reintentar" : "Retry" }));
  await pass();
  expect(screen.getByRole("combobox")).toHaveValue("");
  // It is said that nobody knows whether the request was stored.
  expect(screen.getByRole("alert").textContent).toContain(lang === "es" ? "No se pudo confirmar" : "Could not confirm");
  expect(screen.queryByRole("button", { name: lang === "es" ? "Reintentar" : "Retry" })).toBeNull();
  expect(rpc.mock.calls.filter(([name]) => name === "save_steward_away")).toHaveLength(1);
});
