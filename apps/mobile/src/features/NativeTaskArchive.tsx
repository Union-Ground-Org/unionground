import { useEffect, useState } from 'react';
import { Body, Button, Card, Heading, Notice } from '../components/ui';
import { useNativeUi } from '../lib/useNativeUi';
import { useBusinessOperation, useBusinessWriter } from '../lib/useBusinessWriter';
import { changeTaskArchive, loadTaskArchive, type ArchivedTask } from '../services/taskArchive';
import { taskEditFailure } from '../services/taskEditing';

export function NativeTaskArchiveAction({ id, title, onArchived }: { id: string; title: string; onArchived: () => void }) {
  const { t } = useNativeUi();
  const writer = useBusinessWriter();
  const [confirm, setConfirm] = useState(false);
  const [failure, setFailure] = useState<'denied' | 'failed' | null>(null);
  const [busy, setBusy] = useState(false);
  const [operate] = useBusinessOperation<boolean>(setBusy, false);

  function archive() {
    void operate(true, async () => {
      setFailure(null);
      try {
        await changeTaskArchive(writer, id, true);
        if (await writer.isCurrent()) onArchived();
      } catch (cause) {
        if (await writer.isCurrent()) setFailure(taskEditFailure(cause) === 'not_allowed' ? 'denied' : 'failed');
      }
    });
  }

  if (!confirm) return <Button label={t('Archive task')} variant="secondary" onPress={() => setConfirm(true)} />;
  return <>
    <Body>{t('Archive {title}? You can restore it from Archived.', { title })}</Body>
    {failure === 'denied' ? <Notice>{t('You no longer have permission to archive tasks.')}</Notice> : null}
    {failure === 'failed' ? <Notice>{t('Could not confirm the task was archived. Try again.')}</Notice> : null}
    {busy ? <Body accessibilityRole="alert">{t('Archiving task…')}</Body> : null}
    <Button label={t('Keep the task')} variant="secondary" disabled={busy}
      disabledReason={t('Wait for the task to finish archiving.')} onPress={() => { setConfirm(false); setFailure(null); }} />
    <Button label={t('Archive')} busy={busy} onPress={archive} />
  </>;
}

export function NativeTaskArchive({ onClose, onRestored }: { onClose: () => void; onRestored: (id: string) => void }) {
  const { t } = useNativeUi();
  const writer = useBusinessWriter();
  const [rows, setRows] = useState<ArchivedTask[] | null>(null);
  const [nextCursor, setNextCursor] = useState<ArchivedTask | null>(null);
  const [request, setRequest] = useState<{ cursor: ArchivedTask | null } | null>({ cursor: null });
  const [readError, setReadError] = useState(false);
  const [writeMessage, setWriteMessage] = useState<'denied' | 'failed' | 'restored' | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [operate] = useBusinessOperation<string | null>(setBusy, null);

  useEffect(() => {
    if (!request) return;
    let current = true;
    void loadTaskArchive(writer, request.cursor).then(async (page) => {
      if (!(await writer.isCurrent()) || !current) return;
      setRows((prior) => {
        if (!request.cursor || !prior) return page.tasks;
        const seen = new Set(prior.map((row) => row.id));
        return [...prior, ...page.tasks.filter((row) => !seen.has(row.id))];
      });
      setNextCursor(page.nextCursor);
    }).catch(() => {
      if (current) setReadError(true);
    }).finally(() => {
      if (current) setRequest(null);
    });
    return () => { current = false; };
  }, [request, writer]);

  function restore(id: string) {
    void operate(id, async () => {
      setWriteMessage(null);
      try {
        await changeTaskArchive(writer, id, false);
        if (!(await writer.isCurrent())) return;
        setRows((prior) => prior?.filter((row) => row.id !== id) ?? null);
        setWriteMessage('restored');
        onRestored(id);
      } catch (cause) {
        if (await writer.isCurrent()) setWriteMessage(taskEditFailure(cause) === 'not_allowed' ? 'denied' : 'failed');
      }
    });
  }

  return <>
    <Button label={t('Close archive')} variant="secondary" onPress={onClose} />
    <Heading>{t('Archived')}</Heading>
    {request ? <Body>{t('Loading archived tasks…')}</Body> : null}
    {readError ? <Notice>{t('Could not load archived tasks. Try again.')}</Notice> : null}
    {writeMessage === 'denied' ? <Notice>{t('You no longer have permission to restore tasks.')}</Notice> : null}
    {writeMessage === 'failed' ? <Notice>{t('Could not confirm the task was restored. Try again.')}</Notice> : null}
    {writeMessage === 'restored' ? <Notice tone="good">{t('Task restored.')}</Notice> : null}
    {rows?.map((row) => <Card key={row.id}>
      <Heading level={3}>{row.title}</Heading>
      <Button label={t('Restore')} accessibilityLabel={t('Restore {title}', { title: row.title })}
        busy={busy === row.id} disabled={Boolean(request || (busy && busy !== row.id))}
        disabledReason={t(request ? 'Loading archived tasks…' : 'Wait for the current restore to finish.')}
        onPress={() => restore(row.id)} />
    </Card>)}
    {rows?.length === 0 && !nextCursor && !readError && !request ? <Body>{t('No archived tasks.')}</Body> : null}
    {!request && (readError || nextCursor) ? <Button label={t(readError ? 'Try again' : 'Load more archived tasks')}
      disabled={Boolean(busy)} disabledReason={t('Wait for the current restore to finish.')}
      onPress={() => { setReadError(false); setRequest({ cursor: nextCursor }); }} /> : null}
  </>;
}
