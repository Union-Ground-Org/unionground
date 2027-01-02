// Pushed screen for staff to review reported chapter channel posts (#16430).
// Reached from the `channel.post_reported` notification and from Messages.

import { Redirect } from 'expo-router';
import { useState } from 'react';

import { PinnedHeaderScreen } from '../src/components/PinnedHeader';
import { ReportedChannelPosts } from '../src/components/ReportedChannelPosts';
import { Screen } from '../src/components/ui';
import { useChannelStore } from '../src/data/useChannels';
import { channelModerationText } from '../src/lib/channelModerationCopy';
import { useNativeUi } from '../src/lib/useNativeUi';
import { useApp } from '../src/state/AppProvider';
import { SystemBButtons } from '../src/theme/buttonSystem';

export default function ReportedPostsRoute() {
  const app = useApp();
  const { language } = useNativeUi();
  const store = useChannelStore();
  const [reloadSignal, setReloadSignal] = useState(0);
  if (app.mode === 'signedOut') return <Redirect href="/sign-in" />;
  if (app.mode === 'mfaRequired') return <Redirect href="/mfa-challenge" />;
  const scope = JSON.stringify([
    app.session?.user.id,
    app.organizationID,
    app.dashboard?.member.chapterID,
    app.authorizedRoles,
    app.sampleHat,
    app.chosenStaffRole,
  ]);
  const enabled = app.mode === 'authenticated' && !app.sessionRestricted && !app.sessionRestrictionPending;
  return (
    <SystemBButtons>
      <PinnedHeaderScreen screenName={channelModerationText(language, 'list.title')} language={language}>
                  <Screen onRefresh={() => setReloadSignal((value) => value + 1)}>
            <ReportedChannelPosts
              scope={scope}
              enabled={enabled}
              reloadSignal={reloadSignal}
              onDecided={() => { void store.refresh(); }}
            />
          </Screen>
      </PinnedHeaderScreen>
    </SystemBButtons>
  );
}
