import { useRouter } from 'expo-router';
import { useActionPlanner } from '../../../../src/features/compass/useActionPlanner.js';
import type { PlanTask } from '../../../../src/features/compass/usePlanTasks.js';
import { explicitLiveStaffHat } from '../lib/featureCatalog';
import { useHeldScreenScope } from '../lib/heldScreenScope';
import { resumeDraftOwnerFacts } from '../lib/resumeDraftOwnership';
import { useBusinessWriter } from '../lib/useBusinessWriter';
import { useApp } from '../state/AppProvider';

type Options = { enabled: boolean | null; active?: boolean; source?: PlanTask | null; tasks?: PlanTask[]; refresh?: () => void };

export function useStewardPlan(language: string, { enabled, active, source, tasks, refresh }: Options) {
  const app = useApp();
  const writer = useBusinessWriter();
  const router = useRouter();
  const { session, organizationID, authorizedRoles, chosenStaffRole, sampleHat, dashboard, liveSampleBackend } = app;
  const chapter = dashboard?.member.chapterID;
  const role = sampleHat ?? chosenStaffRole ?? explicitLiveStaffHat(authorizedRoles ?? []);
  // Covering the app is not a change of owner. Hold only the in-memory draft
  // during a same-user recheck. Keep its UI and reads off until reauthorized.
  const checking = resumeDraftOwnerFacts(app, null).checking || (app.mode === 'authenticated' && enabled === null);
  const eligible = enabled && app.mode === 'authenticated' && !app.sessionRestricted
    && role === 'steward' && authorizedRoles?.includes('steward') && session?.user.id && chapter && organizationID;
  const scope = useHeldScreenScope(checking && !app.sessionRestricted, [session?.user.id], [
    Boolean(eligible), organizationID, chapter, role, sampleHat, liveSampleBackend, source?.id,
  ]);
  const allow = Boolean(eligible && !checking && !app.locked && !app.privacyCovered);
  const planner = useActionPlanner(language, scope, allow && chapter && organizationID ? {
    temporary: Boolean(sampleHat || liveSampleBackend), organization: organizationID, chapter,
    client: () => writer.client(), active, source, tasks, refresh,
    openTask: (id: string) => router.push(`/task/${id}` as never),
  } : null);
  return allow ? planner : { ...planner, open: false, work: { ...planner.work, ids: null } };
}
