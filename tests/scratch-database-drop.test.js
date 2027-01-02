// Tooling ledger 1151: a scratch database's forced drop is waited for up to a
// bound, then finishes in the background; a drop that fails in time still
// fails the hook.
import { describe, expect, it, vi } from "vitest";
import { dropScratchDatabase, SCRATCH_DROP_HOOK_MS, SCRATCH_DROP_WAIT_MS } from "./helpers/scratch-database.js";

function fakeAdmin(query) {
  return { query: vi.fn(query), end: vi.fn(async () => {}) };
}

describe("dropping a test's scratch database", () => {
  it("drops it and closes the admin connection", async () => {
    const admin = fakeAdmin(async () => ({}));
    await expect(dropScratchDatabase(admin, "scratch_db")).resolves.toBe("dropped");
    expect(admin.query).toHaveBeenCalledWith("drop database if exists scratch_db with (force)");
    expect(admin.end).toHaveBeenCalledTimes(1);
  });

  it("stops waiting at the bound and closes the connection once the drop ends", async () => {
    let finish;
    const admin = fakeAdmin(() => new Promise((resolve) => { finish = resolve; }));
    await expect(dropScratchDatabase(admin, "scratch_db", { waitMs: 20 })).resolves.toBe("pending");
    expect(admin.end).not.toHaveBeenCalled();
    finish({});
    await vi.waitFor(() => expect(admin.end).toHaveBeenCalledTimes(1));
  });

  it("fails the hook when the drop fails within the wait", async () => {
    const admin = fakeAdmin(async () => { throw new Error("drop refused"); });
    await expect(dropScratchDatabase(admin, "scratch_db")).rejects.toThrow("drop refused");
    expect(admin.end).toHaveBeenCalledTimes(1);
  });

  it("only closes the connection when no scratch database was made, and does nothing without one", async () => {
    const admin = fakeAdmin(async () => ({}));
    await expect(dropScratchDatabase(admin, null)).resolves.toBe("none");
    expect(admin.query).not.toHaveBeenCalled();
    expect(admin.end).toHaveBeenCalledTimes(1);
    await expect(dropScratchDatabase(null, "scratch_db")).resolves.toBe("none");
  });

  it("gives the hook room past the wait", () => {
    expect(SCRATCH_DROP_HOOK_MS).toBeGreaterThan(SCRATCH_DROP_WAIT_MS);
    expect(SCRATCH_DROP_WAIT_MS).toBeGreaterThan(30_000);
  });
});
