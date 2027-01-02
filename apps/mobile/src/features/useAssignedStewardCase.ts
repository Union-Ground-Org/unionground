import { useEffect, useRef, useState } from 'react';
import { useApp } from '../state/AppProvider';
import { withReadDeadline } from '../lib/readDeadline';
import { stewardCaseAssignment, type StewardCaseAssignment } from '../services/stewardCaseNote';
import { retireCaseDrafts } from './caseRetainedDrafts';

// Only an affirmative read shows the tools. An authoritative loss of access
// also retires held drafts; a failed read keeps the drafts and can be retried.
export function useAssignedStewardCase(caseID: string | null, stewardID: string | null, generation: number) {
  const [attempt, setAttempt] = useState(0);
  const key = JSON.stringify([caseID, stewardID, generation, attempt]);
  const [result, setResult] = useState<{ key: string; assignment: StewardCaseAssignment } | null>(null);
  const app = useApp();
  const currentKey = useRef(key);
  currentKey.current = key;
  const context = useRef(app);
  context.current = app;
  useEffect(() => {
    if (!caseID || !stewardID) return;
    let active = true;
    void withReadDeadline(stewardCaseAssignment(caseID, stewardID))
      .then((assignment) => {
        if (!active || currentKey.current !== key) return;
        if (assignment === 'unassigned' && context.current.session?.user.id === stewardID) retireCaseDrafts(context.current, caseID);
        setResult({ key, assignment });
      })
      .catch(() => { if (active && currentKey.current === key) setResult({ key, assignment: 'unknown' }); });
    return () => { active = false; };
  }, [caseID, stewardID, key]);
  // Mask a previous answer during render, before cleanup can run on a change
  // of case, identity or authorization generation.
  const assignment = !caseID || !stewardID ? 'unassigned' : result?.key === key ? result.assignment : 'loading';
  return { assignment, retry: () => setAttempt((current) => current + 1) };
}
