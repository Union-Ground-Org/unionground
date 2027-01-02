// User-initiated SPA navigation must offer an active editor the same chance
// to protect an unsaved draft as the browser's beforeunload event. An editor
// either refuses the move (preventDefault) or holds it (`detail.hold`): then
// the first screen that holds asks once, in the app's own dialog, for every
// one of them, and the move goes ahead when the person agrees.
/** `name` is a ready phrase for the question; `ask` opens it (leaveQuestion.jsx).
 * `gone` hears the yes, also when another screen asked: a window that would
 * stay open over the next page closes itself.
 * @typedef {{name:string,by?:object,gone?:()=>void,ask:(names:string[],go:()=>void,stay:()=>void)=>void}} HeldWork */

// The guard's own question named everything that held the move. No other file
// can say so: each names, with its `by`, whose work its yes covers.
const EVERYTHING = {};
// What the person agreed to lose in the move now under way: everything that
// held it, or one screen's own work (its `by`). Only that is not asked again.
/** @type {object|null} */
let agreed = null;

/** Runs a move after a yes about one screen's own work, named by its `by`:
 * whoever else holds the move still asks.
 * @param {()=>unknown} go @param {object} by */
export async function goWithConsent(go, by) {
  agreed = by;
  try { await go(); } finally { agreed = null; }
}

function consult(type, detail, go, stay) {
  if (agreed === EVERYTHING) return "go";
  /** @type {HeldWork[]} */
  const held = [];
  const hold = (/** @type {HeldWork} */ work) => { if (!agreed || work.by !== agreed) held.push(work); };
  if (!window.dispatchEvent(new CustomEvent(type, { cancelable: true, detail: { ...detail, hold } }))) return "stay";
  if (!held.length) return "go";
  held[0].ask(held.map((work) => work.name), () => {
    held.forEach((work) => work.gone?.());
    void goWithConsent(go, EVERYTHING);
  }, stay);
  return "asking";
}

// True: move now. False: somebody refused, or the app is asking; `retry` runs
// the same move again once the person agrees. `scopeChange` marks a move that
// also changes the worn hat, the chapter or the site view: it ends work in a
// panel that a plain change of page leaves open.
// `keepsForms`: the person, chapter and hat stay the same, as for the other site
// view, so text on the keeper (keptDrafts.jsx) comes back and needs no question.
/** @param {string} path @param {{retry?:()=>unknown,scopeChange?:boolean,keepsForms?:boolean}} [options] */
export function allowWorkspaceNavigation(path, { retry = () => {}, scopeChange = false, keepsForms = false } = {}) {
  return consult("sg:before-navigate", { path, scopeChange, keepsForms }, retry, () => {}) === "go";
}

const agreement = (type, detail) => new Promise((resolve) => {
  const answer = consult(type, detail, () => resolve(true), () => resolve(false));
  if (answer !== "asking") resolve(answer === "go");
});

/** The same question for a caller that can wait for the answer. `waitsForSaves`
 * marks the chapter switch, which starts only after a running save has ended:
 * words on their way to the server need no question there.
 * @param {string} path @param {{scopeChange?:boolean,waitsForSaves?:boolean}} [options] @returns {Promise<boolean>} */
export function agreeToNavigation(path, { scopeChange = false, waitsForSaves = false } = {}) {
  return agreement("sg:before-navigate", { path, scopeChange, waitsForSaves });
}

/** Only for a Sign out the person presses. An expired, revoked or replaced
 * session never asks: it must end at once.
 * @returns {Promise<boolean>} */
export function agreeToSignOut() {
  return agreement("sg:before-sign-out", {});
}
