import { applyStepMove, stepMove } from "../onboardingGuideEngine/adminSide.js";
import { stamped } from "../../lib/sharedFormEdit.js";
import { SharedEditStop, readStored } from "../../lib/useSharedFormEdit.js";

// The organization's stored onboarding steps, read just before each change. save_organization_onboarding_step replaces the whole step, so a
// change made from the page's older copy put a colleague's older text back, and
// switched a step on again that they had just switched off. Staff who manage
// the steps may read every one, switched off or not. `seen` goes with each save,
// so the database refuses it when that copy has changed since.
function readOnboardingSteps(client, organizationId) {
  return readStored(async () => {
    const { data, error } = await client.from("organization_onboarding_steps")
      .select("id,title,description,position,active,updated_at").eq("organization_id", organizationId);
    if (error) throw error;
    return data ?? [];
  });
}

const stepNow = (steps, stepId) => {
  const step = steps.find((item) => item.id === stepId);
  if (!step) throw new SharedEditStop("gone");
  return step;
};

export const stepValues = (step) => ({
  title: step.title ?? "", description: step.description ?? "", position: Number(step.position) || 0, active: step.active !== false,
});

export async function readOnboardingStep(client, organizationId, stepId) {
  const step = stepNow(await readOnboardingSteps(client, organizationId), stepId);
  return stamped(stepValues(step), step.updated_at);
}

// Switches one step on or off and changes nothing else. A step a colleague has
// already switched the same way needs no write.
export async function switchOnboardingStep(client, organizationId, stepId, active, save) {
  const stored = await readOnboardingStep(client, organizationId, stepId);
  if (stored.active !== active) await save({ stepId, ...stored, active, seen: stored });
}

// Moves one step past the neighbour the page shows (`neighbourId`), and past no
// other: a colleague may have moved one of the two already.
export async function moveOnboardingStep(client, organizationId, stepId, direction, neighbourId, save) {
  const steps = await readOnboardingSteps(client, organizationId);
  stepNow(steps, stepId);
  const move = stepMove(steps, stepId, direction);
  if (!move.ok || move.writes[1].stepId !== neighbourId) throw new SharedEditStop("orderChanged");
  // A move saves one of the two steps twice, so each save has seen the one before it.
  const seen = Object.fromEntries(Object.entries(move.originals).map(([id, original]) => [id, stepValues(original)]));
  try {
    await applyStepMove(move, async (write) => {
      await save({ ...write, seen: seen[write.stepId] });
      seen[write.stepId] = stepValues(write);
    });
  } catch (failure) {
    if (failure.restored && failure.cause instanceof SharedEditStop) throw new SharedEditStop("orderChanged");
    throw failure;
  }
}
