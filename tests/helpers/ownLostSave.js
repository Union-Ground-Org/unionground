// A person's own save whose answer never came (#15730), for the fake databases
// of the form tests. "lost": it is stored, only the answer is missing. "late":
// it is stored after the next press has read what is there, just before that
// press's own save arrives. Neither is somebody else's change. "never": it did
// not reach the server at all.
// "lost with 57P01" and the like: stored, but the connection to the database broke
// before its answer, and the API answers with that code instead.
export const LOST_ANSWERS = ["lost", "late", "lost with 57P01", "lost with PGRST001"];
const NO_ANSWER = { data: null, error: { message: "TypeError: Failed to fetch", details: "", hint: "", code: "" } };

export function loseFirstSave(db, functions, how) {
  const real = db.client.rpc.getMockImplementation();
  let first = null, saves = 0;
  const [when, code] = how.split(" with ");
  const answer = code ? { data: null, error: { message: "connection to the server was lost", details: null, hint: null, code }, status: 503 } : NO_ANSWER;
  db.client.rpc.mockImplementation(async (name, args) => {
    if (!functions.includes(name)) return real(name, args);
    saves += 1;
    if (saves === 1) {
      first = () => real(name, args);
      if (when === "lost") await first();
      return answer;
    }
    if (saves === 2 && how === "late") await first();
    return real(name, args);
  });
}
