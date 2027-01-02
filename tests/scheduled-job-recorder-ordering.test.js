// @vitest-environment node
import { describe, expect, it } from "vitest";
import { latestFnBody } from "./helpers/migration.js";

// #12637 added these after #12677's historical 21-entry inventory. Inspect
// their latest executable definitions without widening that older inventory.
describe("scheduled job recorders refuse before the case-graph lock (#12677)", () => {
  it.each([
    "public.record_dues_reminders_dispatch_run",
    "public.record_platform_announcements_dispatch_run",
    "public.record_private_upload_signature_observer_run",
  ])("keeps %s caller and argument refusals ahead of any lock or table access", (name) => {
    const definition = latestFnBody(name);
    const body = definition.match(/\bas\s+(\$function\$|\$\$)([\s\S]*?)\1\s*;\s*$/i)?.[2];

    // Anchor at the body start: no evaluated declaration, read, write or
    // earlier lock may precede either refusal. The accepted path still locks
    // immediately afterwards. IS DISTINCT FROM also refuses a missing role.
    expect(body).toMatch(/^\s*begin\s+if\s+\(select\s+auth\.role\(\)\)\s+is\s+distinct\s+from\s+'service_role'\s+then\s+raise\s+exception\s+'service role required'\s+using\s+errcode\s*=\s*'42501';\s+end\s+if;\s+if\s+p_run_id\s+is\s+null\s+or\s+p_status\s+is\s+null\s+or\s+p_status\s+not\s+in\s*\('in_progress',\s*'completed',\s*'failed'\)\s+then\s+raise\s+exception\s+'invalid scheduled run'\s+using\s+errcode\s*=\s*'22023';\s+end\s+if;\s+perform\s+private\.lock_case_graph\(array\[auth\.uid\(\)\],\s*array\[\]::uuid\[\]\);/i);
  });
});
