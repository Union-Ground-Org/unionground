import { vi } from "vitest";

// A loaded machine: a zero timer is due before React has drawn the state set
// beside it. Code that moves focus from such a timer finds the old screen.
// Undo with vi.restoreAllMocks() or the returned spy. The answer that ends the
// save must come from lateReply(): Node runs due timers right after that step.
export const lateReply = (value) => new Promise((resolve) => { setImmediate(() => resolve(value)); });

export function timersBeforeReact() {
  const real = globalThis.setTimeout;
  return vi.spyOn(globalThis, "setTimeout").mockImplementation((callback, ms, ...rest) => {
    const timer = real(callback, ms, ...rest);
    if (!ms) for (const end = performance.now() + 5; performance.now() < end;);
    return timer;
  });
}
