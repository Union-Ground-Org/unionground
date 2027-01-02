import { randomUUID } from "node:crypto";
import { supabaseRpc } from "./http.js";

const RUN_RECORD_TIMEOUT_MS = 2_000;

// The application can precede its database migration. Only an explicit
// PostgREST missing-function reply on the start means recording is unavailable.
// If the start reply was lost, a terminal attempt can still settle the row.
// The recorder itself refuses to settle an unknown run.
export async function beginOptionalScheduledRun(backend, rpcName, reportUnconfirmed) {
  const runId = randomUUID();
  const write = async (status, allowMissing = false) => {
    try {
      const recorded = await supabaseRpc(backend.url, backend.serviceRoleKey, backend.serviceRoleKey,
        rpcName, { p_run_id: runId, p_status: status }, { timeoutMs: RUN_RECORD_TIMEOUT_MS });
      if (recorded === true) return "recorded";
    } catch (error) {
      if (allowMissing && error?.status === 404 && error?.code === "PGRST202") return "not_installed";
    }
    reportUnconfirmed(status);
    return "unconfirmed";
  };
  const start = await write("in_progress", true);
  return async (status) => start === "not_installed" || await write(status) === "recorded";
}
