import { act, fireEvent, render, screen } from "@testing-library/react";
import { Suspense, lazy, useState } from "react";
import { expect, it, vi } from "vitest";
import { useFocusAfterDraw } from "../src/lib/useFocusAfterDraw.js";

// #15800: focus moves once the result is drawn, once for each request.
it("moves for every request, and not again when a waiting part of the page comes back", async () => {
  let arrive;
  const Late = lazy(() => new Promise((resolve) => { arrive = () => resolve({ default: () => <p>Late piece</p> }); }));
  const moved = vi.fn();
  function Page() {
    const focusAfterDraw = useFocusAfterDraw();
    const [late, setLate] = useState(false);
    const [saved, setSaved] = useState(0);
    return <>
      <button type="button" onClick={() => { setSaved((count) => count + 1); focusAfterDraw(() => { moved(document.querySelector("output").textContent); }); }}>Save</button>
      <output>{saved}</output>
      <button type="button" onClick={() => setLate(true)}>Open</button>
      {late && <Late />}
    </>;
  }
  render(<Suspense fallback={<p>Waiting</p>}><Page /></Suspense>);
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(moved.mock.calls).toEqual([["1"], ["2"]]);
  fireEvent.click(screen.getByRole("button", { name: "Open" }));
  expect(await screen.findByText("Waiting")).toBeInTheDocument();
  await act(async () => { arrive(); });
  expect(await screen.findByText("Late piece")).toBeInTheDocument();
  expect(moved).toHaveBeenCalledTimes(2);
});
