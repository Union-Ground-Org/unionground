import { lazy, Suspense, useEffect, useState } from 'react';

import { weeklyCheckInScope } from '../features/weeklyCheckInAccess';
import type { PlusTab } from '../lib/plusChooser';
import { useApp } from '../state/AppProvider';

const Owner = lazy(() => import('../features/WeeklyCheckInOwner'));

// #13762, area 7: Check in on Campaign's +. The tab layout mounts this once. From
// the first visit to Campaign it asks the server on each visit, on return to the
// app, after a save and when the open week ends, and it opens the member's own
// sheet over Campaign. Losing the sign-in, chapter, role, lock or cover drops the
// answer and the sheet with it. The reads load with that first visit, so a tab
// layout that never shows Campaign does not pull in the Supabase client.
export function WeeklyCheckInHost({ enabled, tab }: { enabled: boolean; tab: string | null }) {
  const scope = weeklyCheckInScope(useApp());
  const visiting = enabled && tab === 'campaign';
  const [visited, setVisited] = useState(visiting);
  useEffect(() => { if (visiting) setVisited(true); }, [visiting]);
  if (!scope || !visited) return null;
  return <Suspense fallback={null}><Owner key={scope.key} scope={scope} visiting={visiting} /></Suspense>;
}
