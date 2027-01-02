import { withLoadDeadline } from "../../lib/loadDeadline.js";
import { isServerRefusal, sentCopy } from "../../lib/sharedFormEdit.js";
import { SharedEditStop, readStored } from "../../lib/useSharedFormEdit.js";

// The organization's stored welcome campaigns, read just before each change. The saves replace a whole campaign or message and set an
// enrollment to any state, so a change made from the page's older copy put an
// archived campaign, a switched-off message or a cancelled member back, and
// members got the email. The send queue takes whatever is active. `seen` goes
// with each change, so the database refuses it when that copy has changed since.

const LAST_ID = "ffffffff-ffff-ffff-ffff-ffffffffffff";

async function campaignNow(adapter, actor, campaignId) {
  return readStored(async () => (await adapter.readWelcomeCampaigns(actor)).find((item) => item.id === campaignId));
}

async function stepNow(adapter, actor, campaignId, stepId) {
  const step = (await campaignNow(adapter, actor, campaignId)).steps.find((item) => item.id === stepId);
  if (!step) throw new SharedEditStop("gone");
  return step;
}

// A step as its form holds it: the number fields hold text.
export const welcomeStepValues = (step) => ({
  position: String(step?.position ?? ""), delayDays: String(step?.delayDays ?? ""), locale: step?.locale || "en",
  subject: step?.subject ?? "", body: step?.body ?? "", active: step?.active !== false,
});

export async function readWelcomeStep(adapter, actor, campaignId, stepId) {
  return welcomeStepValues(await stepNow(adapter, actor, campaignId, stepId));
}

// The saves of each item that may have no answer: the page's list still shows
// the copy from before them. What they asked for is never called somebody else's
// change. The next press names them (`ids`), and the server says when one is
// stored after all and the item has changed since: then it stops once, naming
// nobody (see the form's own memory in useSharedFormEdit.js).
const waiting = new WeakMap();
const itemsOf = (adapter) => waiting.get(adapter) ?? waiting.set(adapter, new Map()).get(adapter);
const isOwn = (adapter, id, matches) => Boolean(itemsOf(adapter).get(id)?.asked.some(matches));
async function named(adapter, id, asked, matches, send) {
  const items = itemsOf(adapter);
  const { ids, asked: earlier } = items.get(id) ?? { ids: [], asked: [] };
  // The last one is what is stored: it has arrived, and needs no naming.
  const unanswered = earlier.length && matches(earlier[earlier.length - 1]) ? [] : ids;
  const save = globalThis.crypto?.randomUUID?.();
  items.set(id, { ids: save ? [...unanswered, save] : unanswered, asked: [...earlier, asked] });
  try {
    const result = await send(save ? { save, unanswered } : {});
    items.delete(id);
    return result;
  } catch (error) {
    // Refused with a code: certainly not stored.
    if (isServerRefusal(error)) items.set(id, { ids: unanswered, asked: earlier });
    if (!(error instanceof SharedEditStop)) throw error;
    items.delete(id);
    throw error.reason === "changed" && unanswered.length ? new SharedEditStop("unclear") : error;
  }
}
// What stops a press: said about somebody else, unless the person did it.
function stopFor(adapter, id, reason, matches) {
  if (!isOwn(adapter, id, matches)) return new SharedEditStop(reason);
  itemsOf(adapter).delete(id);
  return new SharedEditStop("unclear");
}

// A message as the page shows it, or as the person's own save asked for it.
const sameWords = (one, other) => Object.keys(one).every((name) => (typeof one[name] === "string" ? one[name].trim() === String(other[name]).trim() : one[name] === other[name]));
const knownMessage = (adapter, stored, shown) => JSON.stringify(stored) === JSON.stringify(shown)
  || isOwn(adapter, stored.id, (asked) => !asked.unseen && sameWords(welcomeStepValues(stored), asked));
const knownMessages = (adapter, stored, shown) => stored.length === shown.length
  && stored.every((step) => { const known = shown.find((item) => item.id === step.id); return known && knownMessage(adapter, step, known); });

// The edit form's save. The form names its own saves; the list keeps the words
// and the name too. `unseen`: the save carries a colleague's newer words, which
// the person is told about only once it is answered, so they do not know them yet.
const MESSAGE_FIELDS = ["locale", "subject", "body", "active"];
export async function saveWelcomeStepEdit(adapter, actor, campaignId, stepId, { values, attempt, kept }, now) {
  const items = itemsOf(adapter);
  const before = items.get(stepId) ?? { ids: [], asked: [] };
  const unseen = kept.some((name) => MESSAGE_FIELDS.includes(name));
  items.set(stepId, { ids: attempt.save ? [...before.ids, attempt.save] : before.ids, asked: [...before.asked, unseen ? { ...values, unseen } : values] });
  try {
    await adapter.saveWelcomeStep(actor, { campaignId, stepId, ...values, seen: { ...now, ...attempt } });
    items.delete(stepId);
  } catch (error) {
    if (error instanceof SharedEditStop || isServerRefusal(error)) items.set(stepId, before);
    throw error;
  }
}

// Pause, activate or archive, and nothing else. An archived campaign stays
// archived, and activating never sends messages the person has not seen.
export async function setWelcomeCampaignState(adapter, actor, shown, state) {
  const stored = await campaignNow(adapter, actor, shown.id);
  if (stored.state === state) return;
  if (stored.state === "archived") throw stopFor(adapter, shown.id, "campaignArchived", (asked) => asked.state === "archived");
  if (state === "active" && !knownMessages(adapter, stored.steps, shown.steps)) throw new SharedEditStop("welcomeMessages");
  await named(adapter, shown.id, { state }, (last) => last.state === stored.state, (attempt) => adapter.saveWelcomeCampaign(actor, { campaignId: shown.id, name: stored.name, state, seen: { ...stored, ...attempt } }));
}

// Switches one message on or off and keeps its stored words and day. `inForm`:
// what the page has sent for the message (sentFor), so its edit form knows of
// this save too while it may have no answer.
export async function switchWelcomeStep(adapter, actor, campaignId, shown, active, inForm) {
  const stored = await stepNow(adapter, actor, campaignId, shown.id);
  if (stored.active === active) return;
  if (active && !knownMessage(adapter, stored, shown)) throw new SharedEditStop("welcomeMessages");
  const now = welcomeStepValues(stored), asked = { ...now, active }, { sent, ids } = inForm;
  const unseen = !knownMessage(adapter, stored, shown);
  try {
    await named(adapter, stored.id, unseen ? { ...asked, unseen } : asked, (last) => sameWords(now, last), (attempt) => {
      Object.assign(inForm, { sent: [...sent, sentCopy({ draft: asked }, now, asked)], ids: attempt.save ? [...ids, attempt.save] : ids });
      return adapter.saveWelcomeStep(actor, { ...stored, campaignId, stepId: stored.id, active, seen: { ...stored, ...attempt } });
    });
    Object.assign(inForm, { sent: [], ids: [] });
  } catch (error) {
    if (error instanceof SharedEditStop || isServerRefusal(error)) Object.assign(inForm, { sent, ids });
    throw error;
  }
}

// One member's stored enrollment. The read lists a campaign's newest ones. One
// loaded further down the page knows its own place; one from the first list has
// moved down since, so it is on a page that follows. The caller limits the time
// of the whole walk.
async function enrollmentNow(adapter, actor, campaign, shown) {
  const sought = (item) => item.id === shown.id;
  const listed = campaign.enrollments.find(sought);
  if (listed) return listed;
  let place = shown.enrolledAt ? { enrolledAt: shown.enrolledAt, id: LAST_ID } : campaign.enrollmentNextCursor;
  while (place) {
    const page = await adapter.listWelcomeEnrollments(actor, { campaignId: campaign.id, beforeEnrolledAt: place.enrolledAt, beforeId: place.id, limit: 50 });
    const found = page?.items?.find(sought);
    if (found) return found;
    const next = page?.nextCursor;
    if (next && next.id === place.id && next.enrolledAt === place.enrolledAt) throw new Error("the enrollment list does not move on");
    place = next;
  }
  return null;
}

// Pauses, resumes or cancels one member's enrollment.
export async function setWelcomeEnrollmentState(adapter, actor, campaignId, shown, state) {
  const campaign = await campaignNow(adapter, actor, campaignId);
  const stored = await readStored(() => withLoadDeadline(() => enrollmentNow(adapter, actor, campaign, shown)));
  if (stored.state === state) return;
  if (["cancelled", "completed"].includes(stored.state)) throw stopFor(adapter, shown.id, "enrollmentEnded", (asked) => asked.state === stored.state);
  await named(adapter, shown.id, { state }, (last) => last.state === stored.state, (attempt) => adapter.transitionWelcome(actor, { enrollmentId: shown.id, state, seen: { ...stored, ...attempt } }));
}
