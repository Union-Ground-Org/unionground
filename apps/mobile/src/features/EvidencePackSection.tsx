import { evidencePackCopy } from '../lib/evidencePackCopy';
import { useLayoutEffect, useRef, useState } from 'react';
import { EvidencePackError, evidencePackProblem } from '../../../../src/features/payProofLog/evidencePack.js';
import { formatZoneInstant, groupTimeZone } from '../../../../src/lib/zoneTime.js';
import { Body, Button, Card, Notice } from '../components/ui';
import { useNativeUi } from '../lib/useNativeUi';
import type { EvidenceLogEntry } from '../services/payProofLog';
import type { MobileSessionWriter } from '../services/supabase';

export function EvidencePackSection({ entries, writer }: { entries: EvidenceLogEntry[]; writer: MobileSessionWriter }) {
  const { language, regionalFormats } = useNativeUi();
  const copy = evidencePackCopy(language);
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => { active.current?.abort(); }, [writer.userId]);
  const selected = entries.filter(entry => ids.includes(entry.id));
  const problem = evidencePackProblem(selected);
  async function share() {
    if (active.current || problem) return;
    const operation = new AbortController();
    active.current = operation;
    setBusy(true);
    setError('');
    try {
      const { shareEvidencePack } = await import('../services/evidencePack');
      await shareEvidencePack(selected, writer, language, operation.signal);
    } catch (failure) {
      if (!operation.signal.aborted) {
        const reason: keyof typeof copy = failure instanceof EvidencePackError ? failure.reason : 'prepare';
        setError(copy[reason]);
      }
    } finally {
      active.current = null;
      if (!operation.signal.aborted) setBusy(false);
    }
  }
  return (
    <Card>
      <Button label={copy.title} expanded={open} onPress={() => setOpen(value => !value)} variant="secondary" />
      {open ? <>
        <Body>{copy.help}</Body>
        {entries.map(entry => (
          <Button
            key={entry.id}
            variant="secondary"
            selected={ids.includes(entry.id)}
            label={`${entry.title} · ${formatZoneInstant(entry.recordedAt, language, groupTimeZone(entry.timeZone), regionalFormats)} · ${copy.files}: ${entry.files?.length ?? 0}`}
            disabled={busy}
            disabledReason={busy ? copy.working : undefined}
            disabledReasonInline={false}
            onPress={() => {
              setError('');
              setIds(items => items.includes(entry.id) ? items.filter(id => id !== entry.id) : [...items, entry.id]);
            }}
          />
        ))}
        <Body>{copy.selected}: {selected.length}</Body>
        {error ? <Notice>{error}</Notice> : null}
        <Button label={busy ? copy.working : copy.send} onPress={() => { void share(); }}
          busy={busy} disabled={Boolean(problem)} disabledReason={problem ? copy[problem] : undefined} />
      </> : null}
    </Card>
  );
}
