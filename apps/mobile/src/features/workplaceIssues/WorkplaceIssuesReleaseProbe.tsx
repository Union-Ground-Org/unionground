import { useEffect } from 'react';

import { useBusinessWriter } from '../../lib/useBusinessWriter';
import { WorkplaceIssueError, listWorkplaceIssues } from '../../services/workplaceIssues';
import { useApp } from '../../state/AppProvider';
import { publishWorkplaceIssuesRelease, workplaceIssuesAnswer, workplaceIssuesScope } from './workplaceIssuesRelease';

// #14666 S3: the one read that says whether the workplace issue tracker is
// released for the person's chapter (workplaceIssuesRelease.ts). The tab
// layout's Workplace issue sheet loads this probe once the person wears the
// Steward hat in a chapter, so the tab layout keeps no client import of its
// own (as LogCallSheet loads its body). One read per person, organization and
// chapter. A refusal (switch off, no access, an older server) is an answer and
// holds the tool hidden; a lost answer is forgotten and asked again next time.
export function useWorkplaceIssuesReleaseRead(): void {
  const scope = workplaceIssuesScope(useApp());
  const writer = useBusinessWriter();
  const key = scope?.key ?? null;
  const chapterID = scope?.chapterID ?? null;
  useEffect(() => {
    if (!key || !chapterID || workplaceIssuesAnswer(key) !== null) return;
    publishWorkplaceIssuesRelease(key, 'pending');
    void listWorkplaceIssues(writer, chapterID, { status: null, worksite: null }, null, 1)
      .then(() => { publishWorkplaceIssuesRelease(key, 'released'); })
      .catch((error: unknown) => {
        publishWorkplaceIssuesRelease(key, error instanceof WorkplaceIssueError && error.reason ? 'held' : null);
      });
  }, [chapterID, key, writer]);
}

/** Draws nothing; makes the release read for the current scope. */
export function WorkplaceIssuesReleaseProbe() {
  useWorkplaceIssuesReleaseRead();
  return null;
}
