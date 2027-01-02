// Record #13856, lines 1, 3 and 4: the figures and the saved layout behind
// the phone's My reports. The layout is the website's own
// (get_my_report_preferences); a change shows at once and is saved in the
// order it was made, and a save that fails is said in words, as on the
// website, without taking the change back.
import { useCallback, useEffect, useRef, useState } from 'react';

import { EMPTY_LAYOUT, type MyReportsInputs, type MyReportsLanguage, type ReportLayout } from '../lib/myReportsCards';
import { loadMyReportsInputs, loadReportLayout, saveReportLayout } from '../services/myReports';
import type { MobileSessionWriter } from '../services/supabase';

export type LayoutState = 'loading' | 'ready' | 'unreadable';

export function useMyReports({ userID, language, bundledRightsAvailable, ready, writer }: {
  userID: string | null;
  language: MyReportsLanguage;
  bundledRightsAvailable: boolean;
  ready: boolean;
  writer: Pick<MobileSessionWriter, 'client' | 'isCurrent'>;
}) {
  const [inputs, setInputs] = useState<MyReportsInputs | null>(null);
  const [layout, setLayout] = useState<ReportLayout>(EMPTY_LAYOUT);
  const [layoutState, setLayoutState] = useState<LayoutState>('loading');
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const pending = useRef(0);
  const current = useRef(true);
  useEffect(() => { current.current = true; return () => { current.current = false; }; }, []);

  useEffect(() => {
    if (!userID || !ready) return undefined;
    let live = true;
    setInputs(null);
    void loadMyReportsInputs({ userID, language, bundledRightsAvailable, now: Date.now() }).then((value) => { if (live) setInputs(value); });
    return () => { live = false; };
  }, [userID, language, bundledRightsAvailable, ready]);

  useEffect(() => {
    if (!userID) return undefined;
    let live = true;
    setLayoutState('loading');
    void loadReportLayout().then((value) => {
      if (!live) return;
      setLayout(value ?? EMPTY_LAYOUT);
      setLayoutState('ready');
    }).catch(() => { if (live) setLayoutState('unreadable'); }); // swallow-ok: an unread layout is shown in words and every change is held
    return () => { live = false; };
  }, [userID]);

  const persist = useCallback((next: ReportLayout) => {
    if (layoutState !== 'ready') return;
    setLayout(next);
    setSaving(true);
    pending.current += 1;
    queue.current = queue.current.catch(() => undefined).then(() => saveReportLayout(writer, next)) // swallow-ok: the queue only waits for an earlier save, whose own failure is already shown
      .then(() => { if (current.current) setSaveFailed(false); }, () => { if (current.current) setSaveFailed(true); })
      .finally(() => { pending.current -= 1; if (current.current && pending.current === 0) setSaving(false); });
  }, [layoutState, writer]);

  return { inputs, layout, layoutState, saving, saveFailed, persist };
}
