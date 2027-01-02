import { useEffect, useState } from 'react';
import { formsWithoutStewardRows, formsWithoutStewardUnavailable, formsWithoutStewardUnits } from '../../../../src/lib/formsWithoutSteward.js';
import { Body, Button, Card, Heading, Notice } from '../components/ui';
import { withReadDeadline } from '../lib/readDeadline';
import { useBusinessWriter } from '../lib/useBusinessWriter';
import { useNativeUi } from '../lib/useNativeUi';
import { businessRpc } from '../services/businessWriters';

type Row = { chapterId: string; chapterName: string; shows: 'number' | 'some' | 'members'; count: number | null; units: string[] };
const sentences = {
  number: '{chapter}: {count} forms are waiting and no committee member can read them.',
  some: '{chapter}: at least one form is waiting and no committee member can read it.',
  members: '{chapter}: some workers have no committee member. Nobody can read what they send, not even a form with a deadline.',
} as const;

// What the pressed button started, beside the member search it leads to.
export function AssigningSteward({ chapter }: { chapter: string | undefined }) {
  const { t } = useNativeUi();
  return chapter ? <Body>{t('Assigning a committee member in {chapter}. Find the worker first.', { chapter })}</Body> : null;
}

// #16151: where a form waits that no Steward can read, on the screens where an
// Admin or an Advisor assigns one. It names a chapter and its units, never a
// member or a form. `revision` changes after a saved role.
export function FormsWithoutStewardCard({ chapters, revision, busy = false, choose }: {
  chapters: readonly { id: string }[]; revision: unknown; busy?: boolean; choose: (chapterId: string) => void;
}) {
  const { t } = useNativeUi();
  const writer = useBusinessWriter();
  const [rows, setRows] = useState<Row[] | 'failed'>([]);
  const [again, retry] = useState(0);
  useEffect(() => {
    let current = true;
    void withReadDeadline(businessRpc(writer, 'get_forms_without_steward')).then(answer => {
      if (current) setRows(formsWithoutStewardRows(answer) as Row[]);
    }).catch((error: unknown) => {
      if (current) setRows(formsWithoutStewardUnavailable(error as { code?: string }) ? [] : 'failed');
    });
    return () => { current = false; };
  }, [writer, revision, again]);
  if (rows === 'failed') return <Card>
    <Notice>{t('Could not check whether forms are waiting without a committee member.')}</Notice>
    <Button label={t('Try again')} variant="secondary" onPress={() => retry(n => n + 1)} />
  </Card>;
  // Only a chapter this screen lists, so its button always leads somewhere.
  const listed = rows.filter(row => chapters.some(chapter => chapter.id === row.chapterId));
  if (!listed.length) return null;
  return <Card>
    <Heading level={2}>{t('Workers without a committee member')}</Heading>
    {listed.map(row => {
      const units = formsWithoutStewardUnits(row.units);
      const said = t(sentences[row.shows], { chapter: row.chapterName, count: row.count ?? 0 });
      return [
        <Body key={row.chapterId}>{said}</Body>,
        units.names ? <Body key={`${row.chapterId}:units`} muted>{units.more
          ? t('Units without a committee member: {units} and {count} more.', { units: units.names, count: units.more })
          : t('Units without a committee member: {units}.', { units: units.names })}</Body> : null,
        <Button key={`${row.chapterId}:assign`} fitWords variant="secondary" label={t('Assign a committee member in {chapter}', { chapter: row.chapterName })}
          disabled={busy} disabledReason={busy ? t('Wait for the current action to finish.') : undefined} onPress={() => choose(row.chapterId)} />,
      ];
    })}
    <Body muted>{t('Assign a committee member so that somebody can read what these workers send. Only the committee member opens the forms.')}</Body>
  </Card>;
}
