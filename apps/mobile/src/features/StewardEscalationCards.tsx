import { useEffect, useState } from 'react';
import { escalationWord, GROUP_STEP_KINDS, groupProposalBody, type EscalationWord } from '../../../../src/lib/stewardEscalation.js';
import { Body, Button, Card, Heading } from '../components/ui';
import { useNativeUi } from '../lib/useNativeUi';
import { listMyStewardMessageRecipients } from '../services/stewardMessages';
import { StewardMessageCard } from './StewardMessageCard';

// #14158 (AS4): the website's StewardEscalation on the phones, with the same
// words (src/lib/stewardEscalation.js).

/** One tap from an issue to its campaign lead, or to one who covers the worker. */
export function StewardHelpCard({ caseID, reference }: { caseID: string; reference: string }) {
  const { language } = useNativeUi();
  return <StewardMessageCard purpose="case_help" caseID={caseID} fixed
    heading={escalationWord(language, 'help')}
    body={escalationWord(language, 'helpBody', { reference })}
    label={(name) => escalationWord(language, 'helpLabel', { name })} />;
}

/**
 * Every type the reports chart shows offers a group step; a Hidden type is
 * never named here. It draws nothing where this person may not propose one, or
 * before the server has the function. This edition proposes one kind of step, a
 * campaign, as the website does.
 */
export function GroupStepProposals({ types }: { types: readonly { key: string; label: string }[] }) {
  const { language } = useNativeUi();
  const [offered, setOffered] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const kind = GROUP_STEP_KINDS[0]!;
  const any = types.length > 0;
  useEffect(() => {
    if (!any) { setOffered(false); return undefined; }
    let current = true;
    void listMyStewardMessageRecipients('group_proposal', null).then(
      (people) => { if (current) setOffered(people !== null); },
      // Where the step has never been offered, a failed read changes nothing;
      // otherwise its own card says what could not be read, and offers Try again.
      (error: { offered?: boolean } | null) => { if (current) setOffered(error?.offered !== false); },
    );
    return () => { current = false; };
  }, [any]);
  if (!offered || !any) return null;
  const word = (key: EscalationWord, values?: Record<string, string>) => escalationWord(language, key, values);
  const topic = types.find((type) => type.key === open) ?? null;
  return <>
    <Card>
      <Heading level={3}>{word('together')}</Heading>
      <Body muted>{word('togetherIntro')}</Body>
      {types.map((type) => <Button key={type.key} label={type.label} variant="secondary" fitWords expanded={open === type.key}
        accessibilityLabel={word('togetherAbout', { topic: type.label })} onPress={() => setOpen(open === type.key ? null : type.key)} />)}
    </Card>
    {topic ? <StewardMessageCard key={topic.key} purpose="group_proposal" fixed heading={word(kind)}
      body={groupProposalBody(language, kind, topic.label)} label={(name) => word('propose', { name })} /> : null}
  </>;
}
