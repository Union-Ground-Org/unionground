import { useCallback, useEffect, useState } from 'react';

import { readPayMark, savePayMark, type PayMark, type PayMarkOwner } from '../../services/payMark';

export type KeptPayMark = { mark: PayMark | null; practice: boolean; save: (next: PayMark | null) => Promise<boolean> };

/** The person's mark once the phone has been read; null before that and with nobody to keep it for. */
export function usePayMark(owner: PayMarkOwner | null): KeptPayMark | null {
  const [read, setRead] = useState<{ owner: PayMarkOwner; mark: PayMark | null } | null>(null);
  useEffect(() => {
    if (!owner) return undefined;
    let active = true;
    const settle = (mark: PayMark | null) => { if (active) setRead({ owner, mark }); };
    // An unreadable store shows no mark; a save reads it again first and says so when that fails too.
    readPayMark(owner).then(settle, () => settle(null));
    return () => { active = false; };
  }, [owner]);
  const save = useCallback(async (next: PayMark | null): Promise<boolean> => {
    if (!owner) return false;
    try {
      await savePayMark(owner, next);
    } catch {
      return false; // swallow-ok: the screen says the change was not saved and keeps the earlier mark
    }
    setRead((current) => (current?.owner === owner ? { owner, mark: next } : current));
    return true;
  }, [owner]);
  return owner && read?.owner === owner ? { mark: read.mark, practice: owner.practice, save } : null;
}
