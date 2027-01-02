// Tooling ledger 1151: a database test that makes its own scratch database
// drops it when it ends. On a loaded proof runner the forced drop can outlast
// the 30-second hook (it timed out on every full Spark plan), failing a run
// whose tests all passed. The drop now runs in the background: the hook waits
// for it up to waitMs, then lets it finish on its own. The scratch database
// lives in a disposable stack that is discarded after the run, so a drop
// still running when the file ends leaves nothing behind. A drop that fails
// within the wait still fails the hook.
export const SCRATCH_DROP_WAIT_MS = 45_000;
// Hook timeout for an afterAll that drops a scratch database: the wait plus
// room to close the connections.
export const SCRATCH_DROP_HOOK_MS = SCRATCH_DROP_WAIT_MS + 15_000;

export async function dropScratchDatabase(admin, database, { waitMs = SCRATCH_DROP_WAIT_MS } = {}) {
  if (!admin) return "none";
  if (!database) {
    await admin.end();
    return "none";
  }
  const drop = admin.query(`drop database if exists ${database} with (force)`).then(() => "dropped", (error) => ({ error }));
  let timer;
  const waited = new Promise((resolve) => {
    timer = setTimeout(() => resolve("pending"), waitMs);
    timer.unref?.();
  });
  const outcome = await Promise.race([drop, waited]);
  clearTimeout(timer);
  if (outcome === "pending") {
    // Still dropping: close the admin connection once the drop is done.
    drop.finally(() => admin.end().catch(() => {}));
    return "pending";
  }
  await admin.end();
  if (outcome?.error) throw outcome.error;
  return outcome;
}
