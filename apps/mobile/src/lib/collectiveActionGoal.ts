// BUG-UG-COLLECTIVE-ACTION-GOAL-FIXED-AT-100-20261111 (#8220): the
// native create form asks for the participation goal instead of sending a fixed
// 100, and an action's editor can correct it. The bounds are the server's
// (public.collective_actions.target_count between 1 and 1,000,000).

export const COLLECTIVE_ACTION_GOAL_MAX = 1_000_000;

// The typed goal as a whole number of people, or null when it is not one the
// server accepts (blank, zero, negative, a fraction or above the maximum).
export function parseCollectiveActionGoal(value: string): number | null {
  const text = value.trim();
  if (!/^\d{1,7}$/.test(text)) return null;
  const goal = Number(text);
  return goal >= 1 && goal <= COLLECTIVE_ACTION_GOAL_MAX ? goal : null;
}

export type EditableCollectiveAction = {
  id: string | null; chapterId: string | null; kind: string; title: string; summary: string;
  status: string; startsAt: string | null; endsAt: string | null;
};

// save_digital_action replaces every field, so a goal correction resends the
// action's own values with only the goal changed.
export function collectiveActionGoalSave(action: EditableCollectiveAction, goal: number): Record<string, unknown> {
  return {
    p_id: action.id, p_chapter_id: action.chapterId, p_action_kind: action.kind, p_title: action.title,
    p_summary: action.summary, p_status: action.status, p_target_count: goal,
    p_starts_at: action.startsAt, p_ends_at: action.endsAt,
  };
}

export type CollectiveActionGoalGroup = { label: string | null; count: number | null; suppressed: boolean };
export type CollectiveActionGoalBreakdown = {
  participantCount: number; targetCount: number;
  byShift: CollectiveActionGoalGroup[]; byClassification: CollectiveActionGoalGroup[];
};

// The public joined total is exact. Suppress the whole dimension when even
// one group is small or withheld, so subtraction cannot reveal that group.
// This also protects against a legacy response during a server rollout.
export function normalizeCollectiveActionGoalBreakdown(value: unknown, actionID: string): CollectiveActionGoalBreakdown {
  const invalid = () => new Error('The goal breakdown response could not be verified.');
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid();
  const row = value as Record<string, unknown>;
  const count = (v: unknown): boolean => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
  if (row.actionId !== actionID || !count(row.participantCount) || !count(row.targetCount)) throw invalid();
  const groups = (input: unknown): CollectiveActionGoalGroup[] => {
    if (!Array.isArray(input)) throw invalid();
    const parsed = input.map((item: unknown) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw invalid();
      const group = item as Record<string, unknown>;
      if (group.label !== null && typeof group.label !== 'string') throw invalid();
      if (group.count !== null && !count(group.count)) throw invalid();
      if (group.suppressed !== undefined && typeof group.suppressed !== 'boolean') throw invalid();
      return { label: typeof group.label === 'string' ? group.label.trim() || null : null,
        count: group.count as number | null, suppressed: group.suppressed === true };
    });
    const suppressed = parsed.some(group => group.suppressed || group.count === null || group.count < 25);
    return parsed.map(group => ({ ...group, count: suppressed ? null : group.count, suppressed }));
  };
  return { participantCount: row.participantCount as number, targetCount: row.targetCount as number,
    byShift: groups(row.byShift), byClassification: groups(row.byClassification) };
}
