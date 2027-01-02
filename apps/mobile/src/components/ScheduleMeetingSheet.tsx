import { useEffect, useState } from 'react';

import { canScheduleMeetingFromPlus } from '../lib/plusChooser';
import { usePlusSheetWindow } from '../lib/usePlusSheetWindow';
import { useNativeUi } from '../lib/useNativeUi';
import { useApp } from '../state/AppProvider';

type BottomSheetComponent = (typeof import('./BottomSheet'))['BottomSheet'];
type ScheduleMeetingSheetBodyComponent = (typeof import('../features/ScheduleMeetingSheetBody'))['ScheduleMeetingSheetBody'];
type LoadedParts = { BottomSheet: BottomSheetComponent; ScheduleMeetingSheetBody: ScheduleMeetingSheetBodyComponent };

let cachedParts: LoadedParts | null = null;

// #13762 (area 4): Meeting in the + chooser opens Schedule a meeting in the
// shared bottom sheet (#13570) from any tab. BottomSheet and the sheet body
// load on first open so tab-layout hosts that never open the sheet do not pull
// in gesture-handler or Supabase modules up front.
export function ScheduleMeetingSheet({ enabled }: { enabled: boolean }) {
  const { t } = useNativeUi();
  const {
    mode, session, sessionRestricted, dashboard, locked, privacyCovered,
    organizationID, authorizedRoles, chapterMemberships, refresh,
  } = useApp();
  const chapterID = dashboard?.member.chapterID ?? null;
  const userID = session?.user.id ?? null;
  const canSchedule = canScheduleMeetingFromPlus({
    mode,
    userID,
    sessionRestricted,
    locked,
    privacyCovered,
    organizationID,
    chapterID,
    authorizedRoles,
    chapterMemberships,
  });
  const { open, closeSheet, scopeKey } = usePlusSheetWindow('meeting', enabled, canSchedule);
  const [parts, setParts] = useState<LoadedParts | null>(cachedParts);

  useEffect(() => {
    if (!open || parts) return undefined;
    let active = true;
    void Promise.all([import('./BottomSheet'), import('../features/ScheduleMeetingSheetBody')]).then(([sheetMod, bodyMod]) => {
      cachedParts = { BottomSheet: sheetMod.BottomSheet, ScheduleMeetingSheetBody: bodyMod.ScheduleMeetingSheetBody };
      if (active) setParts(cachedParts);
    });
    return () => { active = false; };
  }, [open, parts]);

  if (!open || !parts) return null;

  const { BottomSheet, ScheduleMeetingSheetBody } = parts;
  return (
    <BottomSheet
      open
      title={t('Schedule a meeting')}
      onClose={closeSheet}
      testID="schedule-meeting-sheet"
    >
      <ScheduleMeetingSheetBody
        key={scopeKey}
        scopeKey={scopeKey}
        canSchedule={canSchedule}
        onDismiss={closeSheet}
        onDashboardRefresh={refresh}
      />
    </BottomSheet>
  );
}
