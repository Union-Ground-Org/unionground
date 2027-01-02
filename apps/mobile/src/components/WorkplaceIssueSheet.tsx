import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';

import { usePlusSheetWindow } from '../lib/usePlusSheetWindow';
import { useNativeUi } from '../lib/useNativeUi';
import { useRequestGeneration } from '../lib/useRequestGeneration';
import { workplaceIssueWords } from '../lib/workplaceIssuesCopy';
import { useApp } from '../state/AppProvider';
import { useWorkplaceIssuesReleased, workplaceIssuesScope } from '../features/workplaceIssues/workplaceIssuesRelease';

type BottomSheetComponent = (typeof import('./BottomSheet'))['BottomSheet'];
type FormComponent = (typeof import('../features/workplaceIssues/WorkplaceIssueForm'))['WorkplaceIssueForm'];
type LoadedParts = { BottomSheet: BottomSheetComponent; WorkplaceIssueForm: FormComponent };
type ProbeComponent = (typeof import('../features/workplaceIssues/WorkplaceIssuesReleaseProbe'))['WorkplaceIssuesReleaseProbe'];

let cachedParts: LoadedParts | null = null;
let cachedProbe: ProbeComponent | null = null;

// #14666 S3: Workplace issue in the + choices under the
// Steward hat opens Log a workplace issue in the shared bottom sheet from any
// tab, once the tracker is released for the selected chapter. This host also
// makes the one read that says whether it is released (for every surface that
// lists the tool), through a probe loaded for the Steward hat only. The sheet
// and form load when first opened, as Log a call's do. A saved issue opens
// on its own screen.
export function WorkplaceIssueSheet({ enabled }: { enabled: boolean }) {
  const { language } = useNativeUi();
  const router = useRouter();
  const app = useApp();
  const { organizationID, chapterMemberships, locked, privacyCovered, sessionRestricted } = app;
  // The release read loads only for the Steward hat in a chapter.
  const wearsSteward = workplaceIssuesScope(app) !== null;
  const [Probe, setProbe] = useState<ProbeComponent | null>(() => cachedProbe);
  useEffect(() => {
    if (!wearsSteward || Probe) return undefined;
    let active = true;
    void import('../features/workplaceIssues/WorkplaceIssuesReleaseProbe').then((module) => {
      cachedProbe = module.WorkplaceIssuesReleaseProbe;
      if (active) setProbe(() => module.WorkplaceIssuesReleaseProbe);
    });
    return () => { active = false; };
  }, [wearsSteward, Probe]);
  const probe = wearsSteward && Probe ? <Probe /> : null;
  const released = useWorkplaceIssuesReleased();
  const chapterID = (chapterMemberships ?? []).find((entry) => entry.selected && entry.organizationID === organizationID)?.chapterID ?? null;
  const canLog = released && Boolean(chapterID) && !locked && !privacyCovered && !sessionRestricted;
  const { open, closeSheet, scopeKey, retireDraft } = usePlusSheetWindow('issue', enabled, canLog);
  const presentation = useRequestGeneration(open ? scopeKey : null);
  const [parts, setParts] = useState<LoadedParts | null>(cachedParts);

  useEffect(() => {
    if (!open || parts) return undefined;
    let active = true;
    void Promise.all([import('./BottomSheet'), import('../features/workplaceIssues/WorkplaceIssueForm')]).then(([sheet, form]) => {
      cachedParts = { BottomSheet: sheet.BottomSheet, WorkplaceIssueForm: form.WorkplaceIssueForm };
      if (active) setParts(cachedParts);
    });
    return () => { active = false; };
  }, [open, parts]);

  if (!open || !parts || !chapterID) return probe;
  const { BottomSheet, WorkplaceIssueForm } = parts;
  return (
    <>
      {probe}
      <BottomSheet open title={workplaceIssueWords(language, 'newIssue')} onClose={closeSheet} testID="workplace-issue-plus-sheet">
        <WorkplaceIssueForm key={scopeKey} chapterID={chapterID} onCancel={closeSheet} onAccessLost={retireDraft}
          onReviewIssues={() => {
            closeSheet();
            router.push('/feature/steward-workplace-issues' as never);
          }}
          onSaved={(issue) => {
            // A save from before the cover still settles its draft, but it
            // must not dismiss a later sheet or navigate in a different login.
            if (!presentation.capture().isCurrent()) return;
            closeSheet();
            router.push(`/workplace-issue/${encodeURIComponent(issue.id)}` as never);
          }} />
      </BottomSheet>
    </>
  );
}
