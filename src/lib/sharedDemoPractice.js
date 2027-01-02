// A shared demo person writes notices and People lists only as
// practice. Every visitor signs in as the same person, so a saved notice, or
// a next step typed on a People list, would greet every later visitor. The
// named writes answer as the server answers a shared demo write it refuses
// (rpcErrorText.js), so each page says "Practice only" and nothing is sent.
// Reads stay as they are.
async function refusePracticeWrite() {
  throw Object.assign(new Error("Practice only"), { code: "42501", hint: "shared-demo-practice-only" });
}

export const NOTICE_PRACTICE_WRITES = Object.freeze(["publish", "archive", "restore"]);
export const PEOPLE_PRACTICE_WRITES = Object.freeze([
  "saveCurrent", "addMember", "saveSetup", "archiveList", "saveArchivePolicy", "setArchiveHold",
]);

export function withPracticeWrites(api, writes) {
  if (!api) return api;
  return { ...api, ...Object.fromEntries(writes.filter((name) => name in api).map((name) => [name, refusePracticeWrite])) };
}
