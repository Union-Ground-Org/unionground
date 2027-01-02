import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// UX-UNIONGROUND-AUDIT-APPS-LOADING-STATE-20261207 (#12797), area Messages and
// conversations (android-admin-088, android-coordinator-012, android-steward-068
// and the rest): Messages, Notifications, a channel, a task or private
// conversation, Mentions, Reminders, a case and Write to an officer opened on a
// bare loading headline in an empty page. Each now draws the shared loading
// form (spinner, words at the page margin, still skeleton cards); a failure
// keeps the plain message with its retry.
const pages: Record<string, readonly string[]> = {
  'app/messages.tsx': ['<StateMessage\n          loading={!error}\n          title={error ? copy.loadFailedTitle : copy.loadingTitle}'],
  'app/notifications.tsx': ['<StateMessage\n          loading={!error}\n          title={error ? copy.loadFailedTitle : copy.loadingTitle}'],
  'app/channel/[id].tsx': [
    "if (mode === 'booting') return <Screen><StateMessage loading title={t('Channel is loading')}",
    "if (routeState.kind === 'loading') return <Screen><StateMessage loading title={t('Channel is loading')}",
    "sourceState === 'loading') return <Screen><StateMessage loading title={t('Loading selected message')}",
    "<StateMessage\n      loading={replyCheck !== 'failed'}\n      title={t(replyCheck === 'failed' ? 'Selected message could not load' : 'Loading selected message')}",
  ],
  'app/notification-channel.tsx': ["return <Screen><StateMessage loading title={t('Channel is loading')}"],
  'app/task-conversation/[id].tsx': [
    "{!live ? <StateMessage loading title={t('Loading conversation')}",
    "!fresh || messages === null ? <StateMessage loading title={t('Loading conversation')}",
  ],
  'app/peer-conversation/[id].tsx': ["return <Screen><StateMessage loading title={t('Loading conversation')}"],
  'app/mentions.tsx': ["if (status === 'loading') return <Screen><StateMessage loading title={t('Loading your mentions')}"],
  'app/reminders.tsx': [
    "<StateMessage loading title={spanish ? 'Cargando recordatorios' : 'Loading reminders'}",
    // Channel staff reminders, or their failure, can show first; then no placeholder rows sit above them.
    "skeletonRows={receivedChannelReminders.length || channelFailed ? 0 : undefined} />",
  ],
  'app/issue/[id].tsx': ["if (presence === 'loading') return <Screen><StateMessage loading title={t('Loading issue')}"],
  'app/officer-contact.tsx': ["directory.phase === 'loading') return <Screen><StateMessage loading title={t('Write to an officer')}"],
};

describe('Messages and conversation pages load with the shared loading form', () => {
  it.each(Object.entries(pages))('%s', (file, sites) => {
    const source = readFileSync(resolve(file), 'utf8');
    for (const site of sites) expect(source).toContain(site);
  });
});
