import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { demoPracticeFetch, onDemoPractice } from "../apps/mobile/src/lib/demoPracticeAnswer.ts";
import { samplePersonas } from "../src/lib/sampleBackend.js";
import { onPracticeWrite, sharedDemoFetch } from "../src/lib/sharedDemoFetch.js";

const root = "https://fixture.invalid";
const checklist = { p_checklist_id: "checklist", p_idempotency_key: "retry" };
// #16551: name both routes independently of the guards, including older clients.
const operations = [
  ["resolve_member_emergency_checklist", checklist],
  ["resolve_member_emergency_alert_attempt", { ...checklist, p_expected_attempt_id: "attempt" }],
];
const visitor = samplePersonas()[0].email;
const clientFor = (email, wrap, transport) => createClient(root, "publishable", {
  accessToken: async () => `h.${btoa(JSON.stringify({ email }))}.s`,
  global: { fetch: wrap(transport) },
});
const offline = () => vi.fn(async () => new Response(JSON.stringify({ code: "fixture" }), { status: 409 }));

describe.each([
  ["web", sharedDemoFetch, onPracticeWrite],
  ["phone", (transport) => demoPracticeFetch(root, transport), onDemoPractice],
])("%s emergency Resolve practice", (surface, wrap, listen) => {
  it.each(operations)("refuses %s locally without claiming a resolution", async (name, args) => {
    const transport = offline();
    const notice = vi.fn();
    const stop = listen(notice);
    try {
      for (const { email } of samplePersonas()) {
        notice.mockClear();
        const result = await clientFor(email, wrap, transport).rpc(name, args);
        expect(transport).not.toHaveBeenCalled();
        expect(result).toMatchObject({
          data: null, status: 403, error: { code: "42501", hint: "shared-demo-practice-only", message: "Practice only" },
        });
        // The web page explains the refusal itself; only the phone announces it globally.
        expect(notice).toHaveBeenCalledTimes(surface === "phone" ? 1 : 0);
      }
    } finally {
      stop();
    }
  });

  it("passes ordinary Resolve requests and a visitor's read through unchanged", async () => {
    const transport = offline();
    const ordinary = clientFor("person@example.org", wrap, transport);
    for (const [name, args] of operations) {
      expect((await ordinary.rpc(name, args)).status).toBe(409);
      expect(transport).toHaveBeenLastCalledWith(`${root}/rest/v1/rpc/${name}`, expect.objectContaining({ body: JSON.stringify(args) }));
    }
    expect((await clientFor(visitor, wrap, transport).rpc("get_member_support_workspace")).status).toBe(409);
    expect(transport).toHaveBeenCalledTimes(3);
  });
});
