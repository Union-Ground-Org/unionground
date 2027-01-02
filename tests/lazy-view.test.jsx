import { Suspense } from "react";
import { act, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ChunkBoundary } from "../src/components/ChunkBoundary.jsx";
import { lazyView } from "../src/lib/lazyView.js";
import { preloadableLazyView } from "../src/lib/memberShellPreload.js";

describe("lazyView hang deadline", () => {
  it("reaches ChunkBoundary view-error after a hung chunk deadline", async () => {
    const Hung = lazyView(() => new Promise(() => {}), 40);
    render(
      <ChunkBoundary fallback={(dismiss) => (
        <div className="view-error" role="alert">
          <h1>Load failed</h1>
          <button type="button" onClick={dismiss}>Try again</button>
        </div>
      )}>
        <Suspense fallback={<div className="view-loading" role="status">Loading</div>}>
          <Hung />
        </Suspense>
      </ChunkBoundary>,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    expect(await screen.findByRole("alert")).toHaveTextContent("Load failed");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});

// #13140: React 19 holds a suspended boundary's reveal for about 300 ms, so a
// view that suspends on its first render opens late even with a cached chunk.
describe("preloadableLazyView", () => {
  const view = (label) => ({ default: () => <p>{label}</p> });

  it("renders at once, without suspending, once preloaded", async () => {
    let calls = 0;
    const Dialog = preloadableLazyView(() => { calls += 1; return Promise.resolve(view("Notifications")); });
    expect(await Dialog.preload()).toBe(true);
    expect(await Dialog.preload()).toBe(true);
    render(<Suspense fallback={<p role="status">Loading</p>}><Dialog /></Suspense>);
    expect(screen.getByText("Notifications")).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
    expect(calls).toBe(1);
  });

  it("still loads lazily without a preload, and keeps that view when a preload lands later", async () => {
    let finish;
    const Dialog = preloadableLazyView(() => new Promise((resolve) => { finish = resolve; }));
    const { rerender } = render(<Suspense fallback={<p role="status">Loading</p>}><Dialog key="a" /></Suspense>);
    expect(screen.getByRole("status")).toBeInTheDocument();
    await act(async () => { finish(view("Notifications")); });
    expect(await screen.findByText("Notifications")).toBeInTheDocument();
    const shown = screen.getByText("Notifications");
    rerender(<Suspense fallback={<p role="status">Loading</p>}><Dialog key="a" /></Suspense>);
    expect(screen.getByText("Notifications")).toBe(shown);
  });

  it("reports a failed preload and fetches again next time", async () => {
    let calls = 0;
    const Dialog = preloadableLazyView(() => { calls += 1; return calls === 1 ? Promise.reject(new Error("offline")) : Promise.resolve(view("Notifications")); });
    expect(await Dialog.preload()).toBe(false);
    expect(await Dialog.preload()).toBe(true);
    expect(calls).toBe(2);
  });
});
