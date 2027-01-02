import { isDemoPractice } from '../lib/demoPracticeAnswer';
import { useState } from 'react';
import { Body, Button, Card, Heading, Notice } from '../components/ui';
import { adminApprovalText } from '../lib/adminApprovalCopy';
import { memberContactText, type MemberContactKey } from '../lib/memberContactCopy';
import { nativeUiText, type NativeLanguage } from '../lib/nativeUiCopy';
import { useBusinessOperation, useBusinessRequests, useBusinessState, useBusinessWriter } from '../lib/useBusinessWriter';
import { DIRECTORY_EXPORT_LIMIT, requestDirectoryExport, shareMemberDirectory, type DirectoryExportResult } from '../services/memberDirectoryExport';
import { nativeRandomUUID } from '../services/nativeRandomUUID';
import { useApp } from '../state/AppProvider';

// Record #16162: import and export of member contacts on the Admin's Chapter
// memberships page. Whoever manages memberships here may export on the website
// too; only an Admin of the whole organization imports.
const WORDS: Record<Exclude<DirectoryExportResult['state'], 'shared' | 'approval'>, MemberContactKey> = {
  website: 'export.website', changed: 'export.changed', stopped: 'export.stopped', noChapter: 'export.noChapter', tooLarge: 'export.tooLarge', hourly: 'export.failed', verification: 'verification', failed: 'export.failed',
};

export function MemberDirectoryExport({ organizationId, chapterId, language, chapterTerm, openImport, onAsked }: {
  organizationId: string; language: NativeLanguage; chapterTerm?: string;
  // The one chapter a chapter Admin's page shows; null for the whole organization.
  chapterId: string | null;
  openImport?: () => void; onAsked: () => void;
}) {
  const { captureAccountSessionGuard } = useApp();
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer, organizationId);
  const t = memberContactText(language, chapterTerm);
  const approval = adminApprovalText(language, chapterTerm);
  const wait = nativeUiText(language)('Wait for the current action to finish.');
  const [busy, setBusy] = useBusinessState<'export' | 'ask' | null>(null);
  const [operate] = useBusinessOperation<typeof busy>(setBusy, null);
  const [result, setResult] = useState<DirectoryExportResult | null>(null);
  const [asked, setAsked] = useState<{ key: string; answer: 'asked' | 'notNeeded' | 'failed' | 'practice' | null } | null>(null);
  const most = new Intl.NumberFormat(language === 'es' ? 'es' : 'en-US').format(DIRECTORY_EXPORT_LIMIT);

  function exportList() {
    void operate('export', async () => {
      const ticket = requests.capture(), ownsLogin = captureAccountSessionGuard(writer.userId);
      setResult(null);
      setAsked(null);
      const next = await shareMemberDirectory(writer, organizationId, chapterId, language, t('export.action'), ownsLogin)
        .catch((): DirectoryExportResult => ({ state: 'failed' }));
      if (ticket.isCurrent()) setResult(next);
    });
  }
  function ask() {
    void operate('ask', async () => {
      const ticket = requests.capture();
      // A lost answer keeps the key, so a second press finds the same request.
      const key = asked?.key ?? nativeRandomUUID();
      let answer: 'asked' | 'notNeeded' | 'failed' | 'practice';
      try { answer = await requestDirectoryExport(writer, language, key); } catch (error) { answer = isDemoPractice(error) ? 'practice' : 'failed'; }
      if (!ticket.isCurrent()) return;
      setAsked({ key, answer });
      if (answer === 'asked') onAsked();
    });
  }

  const hint = result?.state === 'approval' ? result.hint : null;
  return <Card>
    <Heading level={3} fitWords>{t('export.title')}</Heading>
    {openImport ? <Button label={t('title')} variant="secondary" fitWords disabled={busy !== null} disabledReason={wait} onPress={openImport} /> : null}
    <Body muted fitWords>{t('export.note')}</Body>
    <Body muted fitWords>{t('export.limit', { count: most })}</Body>
    <Button label={t(busy === 'export' ? 'export.busy' : 'export.action')} variant="secondary" fitWords busy={busy === 'export'} disabled={busy !== null} disabledReason={wait} onPress={exportList} />
    {!result ? null
      : result.state === 'shared' ? <Notice fitWords tone="good">{t('export.shared', { count: new Intl.NumberFormat(language === 'es' ? 'es' : 'en-US').format(result.count) })}</Notice>
        : hint ? <Notice fitWords>{approval(hint === 'admin-approval-required' ? 'admin_approval_required' : hint === 'second-admin-required' ? 'solo' : 'no_approver')}</Notice>
          : result.state === 'hourly' ? <Notice fitWords>{approval('hourly')}</Notice>
            : result.state !== 'approval' ? <Notice fitWords>{t(WORDS[result.state], { count: most })}</Notice> : null}
    {hint === 'admin-approval-required' && asked?.answer !== 'asked' && asked?.answer !== 'notNeeded'
      ? <Button label={approval('ask')} fitWords busy={busy === 'ask'} disabled={busy !== null} disabledReason={wait} onPress={ask} /> : null}
    {asked?.answer ? <Notice fitWords tone={asked.answer === 'failed' ? 'bad' : 'good'}>
      {asked.answer === 'failed' ? approval('askFailed') : asked.answer === 'practice' ? approval('practice') : t(asked.answer === 'asked' ? 'export.asked' : 'export.notNeeded')}
    </Notice> : null}
  </Card>;
}
