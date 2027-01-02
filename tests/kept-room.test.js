import { afterEach, expect, it, vi } from "vitest";
import { keepRoom } from "../src/components/keptRoom.js";

afterEach(() => { vi.unstubAllGlobals(); });

it("keeps the most room a block has needed, starts again at another width, and lets go", () => {
  let told;
  const observer = { observe: vi.fn(), disconnect: vi.fn() };
  vi.stubGlobal("ResizeObserver", class { constructor(callback) { told = callback; return observer; } });
  const node = document.createElement("div");
  const layout = { width: "300px", height: "52px" };
  vi.stubGlobal("getComputedStyle", () => layout);

  const letGo = keepRoom(node);
  expect(observer.observe).toHaveBeenCalledWith(node);
  told();
  expect(node.style.minHeight).toBe("52px");
  layout.height = "26px"; told();
  expect(node.style.minHeight).toBe("52px");
  layout.height = "78.5px"; told();
  expect(node.style.minHeight).toBe("78.5px");
  Object.assign(layout, { width: "900px", height: "26px" }); told();
  expect(node.style.minHeight).toBe("26px");
  letGo();
  expect(observer.disconnect).toHaveBeenCalledTimes(1);
});

it("does nothing without a block or without size observers", () => {
  expect(keepRoom(null)).toBeUndefined();
  vi.stubGlobal("ResizeObserver", undefined);
  expect(keepRoom(document.createElement("div"))).toBeUndefined();
});
