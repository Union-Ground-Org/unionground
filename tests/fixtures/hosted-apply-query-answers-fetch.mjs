// Tooling ledger 1075: loaded with NODE_OPTIONS=--import into a bare runner
// kit (tests/hosted-migration-apply-runner.test.js) to answer its one
// Management API query the way an outage would: FAKE_QUERY_ANSWER=html502
// answers with an HTML 502 page, FAKE_QUERY_ANSWER=network fails as a network
// error. Tooling ledger 1077: =timeout fails as the 95 s timeout does, and
// =refuse403 answers with a JSON refusal. #12442: =echo fails the way fetch
// does for a malformed token, quoting the whole Authorization header. Each
// request is logged to FAKE_LOG when it is set. Nothing else is expected; any
// other request gets a JSON 418.
import { appendFileSync } from "node:fs";

globalThis.fetch = async (url, init = {}) => {
  if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, `${JSON.stringify({ url: String(url) })}\n`);
  if (!String(url).endsWith("/database/query")) {
    return new Response(JSON.stringify({ message: "unexpected request" }), { status: 418, headers: { "content-type": "application/json" } });
  }
  const answer = process.env.FAKE_QUERY_ANSWER;
  if (answer === "network") throw new TypeError("fetch failed");
  if (answer === "timeout") throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
  if (answer === "echo") throw new TypeError(`Headers.append: "${init.headers?.Authorization}" is an invalid header value.`);
  if (answer === "refuse403") {
    return new Response(JSON.stringify({ message: "Your account does not have the necessary privileges" }), { status: 403, headers: { "content-type": "application/json" } });
  }
  return new Response("<!DOCTYPE html><html><head><title>502 Bad Gateway</title></head></html>", { status: 502, headers: { "content-type": "text/html" } });
};
