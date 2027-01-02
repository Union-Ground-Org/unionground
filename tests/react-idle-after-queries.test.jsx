import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createRequire } from "node:module";
import { Component, useEffect, useState } from "react";
import { afterEach, expect, it, vi } from "vitest";

// TEST-UG-ROOT-TESTS-RACE-UNDER-LOAD-20261224 (#15800): a query that
// finds what React has drawn returns after the effects of that drawing ran.
afterEach(() => { vi.restoreAllMocks(); });

// A loaded machine: the time that passes after a zero timer is set makes it due
// before React's next step.
function loadTheMachine() {
  const real = globalThis.setTimeout;
  vi.spyOn(globalThis, "setTimeout").mockImplementation((callback, ms, ...rest) => {
    const timer = real(callback, ms, ...rest);
    if (ms === 0) for (const end = performance.now() + 5; performance.now() < end;);
    return timer;
  });
}

function Reader({ read, reply }) {
  const [asked, setAsked] = useState(false);
  const [title, setTitle] = useState("");
  useEffect(() => { if (asked) { read(); setTitle("Loaded"); } }, [asked, read]);
  return <><button type="button" onClick={() => { void reply.then(() => setAsked(true)); }}>Read</button>{asked && <p>Refreshing…</p>}<p>{title}</p></>;
}

it.each([
  ["findBy", () => screen.findByText("Refreshing…")],
  ["waitFor", () => waitFor(() => expect(screen.getByText("Refreshing…")).toBeInTheDocument())],
])("%s returns with the effects of the drawing run, and what they drew", async (_name, query) => {
  for (let round = 0; round < 10; round += 1) {
    const read = vi.fn();
    let answer;
    const view = render(<Reader read={read} reply={new Promise((resolve) => { answer = resolve; })} />);
    fireEvent.click(screen.getByRole("button", { name: "Read" }));
    loadTheMachine();
    globalThis.setImmediate(answer);
    await query();
    expect(read).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Loaded")).toBeInTheDocument();
    vi.restoreAllMocks();
    view.unmount();
  }
});

// Planted faults: the wait must not hide a missing or a failing effect.
it("leaves a missing effect missing", async () => {
  const read = vi.fn();
  function Forgetful() {
    const [asked, setAsked] = useState(false);
    return <><button type="button" onClick={() => { void Promise.resolve().then(() => setAsked(true)); }}>Read</button>{asked && <p>Refreshing…</p>}</>;
  }
  render(<Forgetful />);
  fireEvent.click(screen.getByRole("button", { name: "Read" }));
  await screen.findByText("Refreshing…");
  expect(() => expect(read).toHaveBeenCalled()).toThrow("to be called at least once");
});

it("shows a failing effect's error before the query returns", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  class Boundary extends Component {
    state = { error: null };
    static getDerivedStateFromError(error) { return { error }; }
    render() { return this.state.error ? <p role="alert">{this.state.error.message}</p> : this.props.children; }
  }
  render(<Boundary><Reader read={() => { throw new Error("planted"); }} reply={Promise.resolve()} /></Boundary>);
  fireEvent.click(screen.getByRole("button", { name: "Read" }));
  await screen.findByText("Refreshing…");
  expect(screen.queryByText("Refreshing…")).toBeNull();
  expect(screen.getByRole("alert")).toHaveTextContent("planted");
  errors.mockRestore();
});

it("returns the element on the page when React drew it again meanwhile, and the found one when it left for good", async () => {
  function Redrawn({ stays }) {
    const [round, setRound] = useState(0);
    useEffect(() => { if (round === 1) setRound(2); }, [round]);
    return <><button type="button" onClick={() => { void Promise.resolve().then(() => setRound(1)); }}>Go</button>{(round === 1 || (round === 2 && stays)) && <p key={round}>Drawn</p>}</>;
  }
  const first = render(<Redrawn stays />);
  fireEvent.click(screen.getByRole("button", { name: "Go" }));
  expect(await screen.findByText("Drawn")).toBeInTheDocument();
  first.unmount();
  render(<Redrawn stays={false} />);
  fireEvent.click(screen.getByRole("button", { name: "Go" }));
  const from = performance.now();
  // Its own limit of 3 s is for finding it, not for the second look.
  const left = await screen.findByText("Drawn", undefined, { timeout: 3_000 });
  expect(left).toHaveTextContent("Drawn");
  expect(left.isConnected).toBe(false);
  expect(performance.now() - from).toBeLessThan(2_500);
});

it("ends after its limit and names the test when React never comes to rest", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { unstable_IdlePriority: idle, unstable_NormalPriority: normal, unstable_scheduleCallback: schedule } = createRequire(createRequire(import.meta.url).resolve("react-dom"))("scheduler");
  // Busy for 0.7 s, at rest for one turn, busy again: one limit for all of it.
  let busy = true;
  let until = 0;
  const work = () => (performance.now() < until ? work : void (busy && schedule(idle, begin)));
  const begin = () => { until = performance.now() + 700; schedule(normal, work); };
  render(<p>Drawn</p>);
  begin();
  const from = performance.now();
  try { expect(await screen.findByText("Drawn")).toBeInTheDocument(); } finally { busy = false; }
  expect(performance.now() - from).toBeLessThan(3_000);
  expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("ends after its limit and names the test"));
});

it("still fails a query for something that never appears", async () => {
  await expect(screen.findByText("Never", undefined, { timeout: 30 })).rejects.toThrow("Never");
});
