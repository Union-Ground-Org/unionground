import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MESSAGE_WORKFLOW_DEFAULT,
  useMessageWorkflowPreference,
} from "../src/lib/messageWorkflow.js";

// REQ-UG-MESSAGES-HOME-SECTIONS-WITH-NEWEST-FIRST-SWITCH-20261209
// (#13571): a layout this browser cannot store is not applied. Messages stays
// in the layout it had, and the setter reports the failure so Settings can
// say why.
beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

function refuseWrites() {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("Storage unavailable", "QuotaExceededError");
  });
}

describe("messaging layout without writable storage", () => {
  it("keeps the layout it had, reports the failure and tells no other view", () => {
    refuseWrites();
    const first = renderHook(() => useMessageWorkflowPreference("member-a"));
    const mirror = renderHook(() => useMessageWorkflowPreference("member-a"));

    let saved;
    act(() => { saved = first.result.current[1]("newest"); });

    expect(saved).toBe(false);
    expect(first.result.current[0]).toBe(MESSAGE_WORKFLOW_DEFAULT);
    expect(mirror.result.current[0]).toBe(MESSAGE_WORKFLOW_DEFAULT);
  });

  it("keeps an older stored layout when the new choice cannot be stored", () => {
    localStorage.setItem("unionground:messaging-workflow:v1:member-a", "newest");
    refuseWrites();
    const hook = renderHook(() => useMessageWorkflowPreference("member-a"));

    let saved;
    act(() => { saved = hook.result.current[1]("sections"); });

    expect(saved).toBe(false);
    expect(hook.result.current[0]).toBe("newest");
    expect(localStorage.getItem("unionground:messaging-workflow:v1:member-a")).toBe("newest");
  });

  it("opens in Sections when storage reads and writes both fail", () => {
    refuseWrites();
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("Blocked storage"); });
    const hook = renderHook(() => useMessageWorkflowPreference("member-a"));

    let saved;
    act(() => { saved = hook.result.current[1]("newest"); });

    expect(saved).toBe(false);
    expect(hook.result.current[0]).toBe(MESSAGE_WORKFLOW_DEFAULT);
  });

  it("reports a stored choice as saved", () => {
    const hook = renderHook(() => useMessageWorkflowPreference("member-a"));
    let saved;
    act(() => { saved = hook.result.current[1]("newest"); });
    expect(saved).toBe(true);
    expect(hook.result.current[0]).toBe("newest");
  });
});
