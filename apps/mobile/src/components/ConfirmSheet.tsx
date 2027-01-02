import { useEffect, useRef, useState, type RefObject } from 'react';
import type { View } from 'react-native';

import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { BottomSheet } from './BottomSheet';
import { Body, Button } from './ui';

/**
 * A question that holds somebody's name or a group. A system
 * alert reads all of its words aloud the moment it opens, and VoiceOver cannot
 * take a sentence back when the phone locks or changes hands. Here a screen
 * reader hears the plain `title` and `spoken`; `lines` are drawn, and read by
 * whoever moves to them.
 */
export type ConfirmQuestion = {
  title: string;
  lines: string[];
  spoken?: string;
  confirm: string;
  cancel: string;
  danger?: boolean;
  run: () => void;
  /** The button that asked; focus returns to it. */
  opener?: RefObject<View | null>;
};

export function ConfirmSheet({ question, onClose, testID = 'confirm-sheet' }: {
  question: ConfirmQuestion | null;
  onClose: () => void;
  testID?: string;
}) {
  // The words stay while the sheet slides away after an answer. A question that
  // is taken back some other way, as when somebody else signs in, goes at once.
  const [leaving, setLeaving] = useState<ConfirmQuestion | null>(null);
  const shown = question ?? leaving;
  const answered = useRef<ConfirmQuestion | null>(null);
  useEffect(() => { if (question) answered.current = null; }, [question]);
  useAlertAnnouncement(question?.spoken, question);
  if (!shown) return null;
  const close = () => { if (!question) return; setLeaving(question); onClose(); };
  const confirm = () => {
    // One answer for each question, also for a second press while it slides away.
    if (!question || answered.current === question) return;
    answered.current = question;
    close();
    question.run();
  };
  return <BottomSheet open={question !== null} title={shown.title} onClose={close} testID={testID}
    {...(shown.opener ? { returnFocusRef: shown.opener } : {})}
    onClosed={() => setLeaving(null)}
    footer={<>
      <Button fitWords label={shown.confirm} variant={shown.danger ? 'danger' : 'primary'} onPress={confirm} />
      <Button fitWords label={shown.cancel} variant="quiet" onPress={close} />
    </>}>
    {shown.lines.map((line) => <Body key={line} fitWords>{line}</Body>)}
  </BottomSheet>;
}
