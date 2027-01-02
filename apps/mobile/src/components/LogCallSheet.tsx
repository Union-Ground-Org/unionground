import { useCallback, useEffect, useState } from 'react';

import type { PendingCallAccessReceipt } from '../features/LogCallSheetBody';
import { canLogCallFromPlus } from '../lib/plusChooser';
import { usePlusSheetWindow } from '../lib/usePlusSheetWindow';
import { useNativeUi } from '../lib/useNativeUi';
import { useApp } from '../state/AppProvider';

type BottomSheetComponent = (typeof import('./BottomSheet'))['BottomSheet'];
type LogCallBodyComponent = (typeof import('../features/LogCallSheetBody'))['LogCallSheetBody'];
type LoadedParts = { BottomSheet: BottomSheetComponent; LogCallSheetBody: LogCallBodyComponent };

let cachedParts: LoadedParts | null = null;

// #13762 (area 5): Log a call in the + chooser opens the coordinator's Log
// contact on a case inside the shared bottom sheet (#13570) from any tab.
export function LogCallSheet({ enabled }: { enabled: boolean }) {
  const { t } = useNativeUi();
  const {
    mode, session, sessionRestricted, dashboard, locked, privacyCovered,
    organizationID, authorizedRoles, chapterMemberships,
  } = useApp();
  const chapterID = dashboard?.member.chapterID ?? null;
  const userID = session?.user.id ?? null;
  const canLog = canLogCallFromPlus({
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
  const { open, closeSheet, scopeKey } = usePlusSheetWindow('call', enabled, canLog);
  const [parts, setParts] = useState<LoadedParts | null>(cachedParts);
  const [pendingReceipt, setPendingReceipt] = useState<PendingCallAccessReceipt | null>(null);
  const handleReceiptFailed = useCallback((receipt: PendingCallAccessReceipt) => {
    setPendingReceipt(receipt);
  }, []);
  const handleReceiptCleared = useCallback((caseID: string) => {
    setPendingReceipt((current) => (current && current.caseID === caseID && current.scopeKey === scopeKey ? null : current));
  }, [scopeKey]);

  useEffect(() => {
    if (!canLog || (pendingReceipt && pendingReceipt.scopeKey !== scopeKey)) {
      setPendingReceipt(null);
    }
  }, [canLog, pendingReceipt, scopeKey]);

  useEffect(() => {
    if (!open || parts) return undefined;
    let active = true;
    void Promise.all([import('./BottomSheet'), import('../features/LogCallSheetBody')]).then(([sheetMod, bodyMod]) => {
      cachedParts = { BottomSheet: sheetMod.BottomSheet, LogCallSheetBody: bodyMod.LogCallSheetBody };
      if (active) setParts(cachedParts);
    });
    return () => { active = false; };
  }, [open, parts]);

  if (!open || !parts || !chapterID || !userID) return null;

  const { BottomSheet, LogCallSheetBody } = parts;
  const scopedReceipt = pendingReceipt && pendingReceipt.scopeKey === scopeKey ? pendingReceipt : null;
  return (
    <BottomSheet
      open
      title={t('Log a call')}
      onClose={closeSheet}
      testID="log-call-sheet"
    >
      <LogCallSheetBody
        key={scopeKey}
        scopeKey={scopeKey}
        chapterID={chapterID}
        userID={userID}
        organizationID={organizationID}
        pendingReceipt={scopedReceipt}
        onReceiptFailed={handleReceiptFailed}
        onReceiptCleared={handleReceiptCleared}
        onClose={closeSheet}
      />
    </BottomSheet>
  );
}
