// #15873: a person with several staff roles opens the app on the member Home,
// and nothing there said that a role has to be chosen; the choice stood on My
// work only. Until one is chosen, Home asks with the same picker, in the place
// where the chosen role's desk card then stands. Switching stays on My work.
import { useEffect, useState } from 'react';

import { StaffRolePicker } from '../../components/StaffRolePicker';
import { Body, Card, Heading, useOutcomeAnnouncement } from '../../components/ui';
import { requestHomeScrollToTop } from '../../lib/chrome';
import { LIVE_STAFF_ROLE_LABELS } from '../../lib/hatFunctions';
import { useNativeUi } from '../../lib/useNativeUi';
import { useApp } from '../../state/AppProvider';

export function ChooseStaffRoleCard() {
  // The choices hold more than one role only for a signed-in person whose
  // several staff roles the server confirmed (deriveLiveStaffRoles).
  const { sessionRestricted, staffRoleChoices, chosenStaffRole } = useApp();
  const { t, catalogLabel } = useNativeUi();
  const several = !sessionRestricted && staffRoleChoices.length > 1;
  const asking = several && !chosenStaffRole;
  // The pressed button leaves with the card, so the choice made here is said
  // aloud. A Home that opens with a role already chosen says nothing.
  const [asked, setAsked] = useState(false);
  if (asking && !asked) setAsked(true);
  const answer = asked && several ? chosenStaffRole : null;
  // The staff Home puts the announcement below the desk, so the page moves
  // under the reader: at the largest text they stood in the middle of the
  // announcement (seen on an iPhone). Home goes back to its top, above the desk.
  const answered = answer !== null;
  useEffect(() => { if (answered) requestHomeScrollToTop(); }, [answered]);
  useOutcomeAnnouncement(answer ? t('Working as {role}', { role: catalogLabel(LIVE_STAFF_ROLE_LABELS[answer]) }) : null);
  if (!asking) return null;
  return (
    <Card>
      <Heading level={2} fitWords>{t('Choose the role you work as')}</Heading>
      <Body muted fitWords>{t('You hold more than one staff role. Your choice opens that desk here. You can switch later under My work.')}</Body>
      <StaffRolePicker asked />
    </Card>
  );
}
