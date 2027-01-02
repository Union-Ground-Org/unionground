// #16797: every order named in the three reviews of the earlier versions, and the ones that
// show what a page can and cannot know. A step is [what, argument]; a read that is not on
// its way is passed over.
// B is another tab, or another device: only the server joins them.
const reads = (how) => [[how, "chat"], [how, "words"]];
const learnedElsewhere = [["elsewhere", true]];
export const ENDINGS = {
  "both good": [["good", "chat"], ["good", "words"]],
  "only the chats good": [["good", "chat"], ["fail", "words"]],
  "only the channels good": [["fail", "chat"], ["good", "words"]],
  "both failed": reads("fail"),
  "both empty": reads("nothing"),
  "both late": [],
};
// `end`: "hidden" = the page has learned of a block that stands. "server" = nothing is blocked:
// each part is shown after its own good read, and hidden otherwise. Or the endings one by one.
export const ORDERS = [
  { id: "R1-1", what: "Unblock late, Messages opened again, a second Unblock, Block confirmed, then the late answer", from: true, end: "hidden",
    steps: [["press", false], ["stored", 1], ["leave"], ["press", false], ["stored", 2], ["confirm", 2], ...reads("good"), ["press", true], ["stored", 3], ["confirm", 3], ...reads("fail"), ["confirm", 1]] },
  { id: "R1-2", what: "Block late, Messages opened again, Block retried and lost, the page's read saw open, the first Block confirmed, that read answers", from: false, end: "hidden",
    steps: [["press", true], ["leave"], ["press", true], ["lose", 2], ["see", "own"], ["stored", 1], ["confirm", 1], ["good", "own"]] },
  { id: "R1-3", what: "Block stored and lost, the page's read saw the block, retried and lost, the later read fails, the first answers", from: false, end: "chat only",
    steps: [["press", true], ["stored", 1], ["lose", 1], ["see", "own"], ["press", true], ["lose", 2], ["fail", "own"], ...reads("fail"), ["good", "own"]] },
  { id: "R2-1", what: "Unblock late, B blocks, this page refreshes well, then the late answer", from: true, end: "hidden",
    steps: [["press", false], ["stored", 1], ...learnedElsewhere, ["back"], ...reads("good"), ["confirm", 1]] },
  { id: "R2-1b", what: "the same, but the refresh failed", from: true, end: "hidden",
    steps: [["press", false], ["stored", 1], ...learnedElsewhere, ["back"], ...reads("fail"), ["confirm", 1]] },
  { id: "R2-1c", what: "the same, and this page asked nothing", from: true, end: "hidden",
    steps: [["press", false], ["stored", 1], ...learnedElsewhere, ["confirm", 1]] },
  { id: "R2-2", what: "Unblock late, only the chats read, Block pressed, the late answer, Block comes back empty (second)", from: true, end: "server", chat: "shown",
    steps: [["press", false], ["stored", 1], ["back"], ["good", "chat"], ["fail", "words"], ["press", true], ["confirm", 1], ...reads("fail"), ["empty", 2], ["fail", "own"]] },
  { id: "R2-3", what: "Unblock lost, the page's read saw open, B blocks, a good refresh, a failed one, that read answers", from: true, end: "hidden",
    steps: [["press", false], ["stored", 1], ["lose", 1], ["see", "own"], ...reads("fail"), ...learnedElsewhere, ["back"], ...reads("good"), ["back"], ...reads("fail"), ["good", "own"]] },
  { id: "C-1", what: "Block late, only the chats read, Unblock pressed, Block confirmed, Unblock refused (first)", from: false, end: "hidden",
    steps: [["press", true], ["stored", 1], ["back"], ["good", "chat"], ["fail", "words"], ["press", false], ["confirm", 1], ["refuse", 2]] },
  { id: "S-1", what: "Block, confirmed", from: false, end: "hidden", steps: [["press", true], ["stored", 1], ["confirm", 1]] },
  { id: "S-2", what: "Unblock, confirmed", from: true, end: "server", steps: [["press", false], ["stored", 1], ["confirm", 1]] },
  { id: "S-3", what: "Unblock stored, the answer lost", from: true, end: "server", steps: [["press", false], ["stored", 1], ["lose", 1], ["fail", "own"]] },
  { id: "S-4", what: "Unblock stored, the answer empty", from: true, end: "server", steps: [["press", false], ["stored", 1], ["empty", 1], ["fail", "own"]] },
  { id: "S-5", what: "Block refused", from: false, end: "server", chat: "shown", words: "shown", steps: [["press", true], ["refuse", 1]] },
  { id: "K-1", what: "Block stored, the answer lost: only a read can tell", from: false, end: "own read", steps: [["press", true], ["stored", 1], ["lose", 1], ["fail", "own"]] },
  { id: "K-2", what: "B blocks, this page asks once: only that read can tell", from: false, end: "own read", steps: [["elsewhere", true], ["back"]] },
  { id: "K-5", what: "an older Unblock is stored after the confirmed Block: the server holds none", from: true, end: "server",
    steps: [["press", false], ["elsewhere", false], ["back"], ...reads("good"), ["press", true], ["stored", 2], ["confirm", 2], ["stored", 1], ["confirm", 1]] },
];

export async function play(page, order, ending) {
  for (const [what, argument] of [...order.steps, ...ENDINGS[ending]]) await page[what](argument);
}

// Without content no composer opens. A blocked thread still has recovery controls.
export function expected(order, ending) {
  const empty = ending === "both empty" && order.id !== "S-5";
  const { chat, words } = promised(order, ending);
  return { chat: empty ? "hidden" : chat, words };
}
function promised(order, ending) {
  const good = { chat: ["both good", "only the chats good"].includes(ending), words: ["both good", "only the channels good"].includes(ending) };
  if (order.end === "hidden") return { chat: "hidden", words: "hidden" };
  if (order.end === "chat only") return { chat: "hidden", words: good.words ? "hidden" : "shown" };
  if (order.end === "own read") return { chat: good.chat ? "hidden" : "shown", words: good.words ? "hidden" : "shown" };
  return { chat: good.chat ? "shown" : order.chat ?? "hidden", words: good.words ? "shown" : order.words ?? "hidden" };
}

// What the website did before this rule: the same steps played on the code of Main
// 9a11531d6c7, and again on 5afb6865d6a, on which this rule stands, with the same
// outcomes. For each ending, in the order of ENDINGS: the chat, then the channel
// words; h is hidden, s is shown.
const MAIN = {
  "R1-1": "hh hs sh ss hs ss",
  "R1-2": "sh sh sh sh sh sh",
  "R1-3": "hs hs hs hs hs hs",
  "R2-1": "hh hs sh ss hs ss",
  "R2-1b": "hh hs sh ss hs ss",
  "R2-1c": "hh hs sh ss hs ss",
  "R2-2": "ss ss ss ss ss ss",
  "R2-3": "sh sh sh sh sh sh",
  "C-1": "hh hh hh hh hh hh",
  "S-1": "hh hh hh hh hh hh",
  "S-2": "ss ss ss ss hs ss",
  "S-3": "ss sh hs hh hh hh",
  "S-4": "hh hh hh hh hh hh",
  "S-5": "ss ss ss ss ss ss",
  "K-1": "hh hs sh ss hs ss",
  "K-2": "hh hs sh ss hs ss",
  "K-5": "ss ss ss ss hs ss",
};
export function onMain(order, ending) {
  const [chat, words] = MAIN[order.id].split(" ")[Object.keys(ENDINGS).indexOf(ending)];
  return { chat: chat === "h" ? "hidden" : "shown", words: words === "h" ? "hidden" : "shown" };
}
