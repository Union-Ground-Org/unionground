import { emailFromAccessToken } from "../../src/lib/exactSessionStorage.js";
import { isSamplePersonaEmail } from "../../src/lib/sampleBackend.js";
import { json, SHARED_DEMO_PRACTICE_ONLY_HINT } from "./http.js";

// #16388: every visitor of the shared demo signs in as the same few people. A
// route that saves with the server's own key asks this itself, because the
// database then no longer sees who asked. First by the address in the token,
// before anything is looked up; and once the sign-in service has named the
// person, by its answer, so a token without a readable address leads nowhere.
export function isSharedDemoVisitor(token, user = null) {
  return [emailFromAccessToken(token), user?.email].some((email) => isSamplePersonaEmail(typeof email === "string" ? email.trim() : null));
}

export function answerPracticeOnly(response) {
  return json(response, 403, { ok: false, code: SHARED_DEMO_PRACTICE_ONLY_HINT, error: "practice-only", hint: SHARED_DEMO_PRACTICE_ONLY_HINT });
}
