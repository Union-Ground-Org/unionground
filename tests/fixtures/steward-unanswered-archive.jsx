import { createRoot } from 'react-dom/client';
import { StewardView } from '../../src/views/StewardView.jsx';
import { WorkspacePages } from '../../src/components/WorkspacePages.jsx';
import { LanguageProvider } from '../../src/lib/LanguageContext.jsx';
import { GroupTimeZonesProvider } from '../../src/lib/groupTimeZones.js';
import '../../src/lib/i18n/allLanguages.js';
import '../../src/sg-tokens.css';
import '../../src/styles.css';

const params = new URLSearchParams(location.search);
const lang = params.get('lang') || 'en';
document.documentElement.lang = lang;
history.replaceState(null, '', `/m/steward/messages?fixture=unanswered-archive&lang=${lang}`);
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const rows = Array.from({ length: 35 }, (_, i) => {
  const n = i + 1;
  const steward = [1, 3, 4, 5].includes(n);
  return { id: id(n), sender_kind: steward ? 'steward' : 'member',
    sender_name: steward ? 'Example Steward' : 'Example Person', body: `${steward ? 'R' : 'M'}${String(n).padStart(2, '0')}`,
    created_at: new Date(Date.UTC(2026, 11, 1, 12, n)).toISOString(),
    reactions: [], saved: n === 3, reminder: n === 4 ? { id: 'reminder' } : null };
});
const thread = { id: 'fixture-thread', memberName: 'Example Person', memberInitials: 'EP',
  preview: 'M35', updatedAt: rows.at(-1).created_at, awaitingReply: true };
const page = { rows: [], nextCursor: null, total: 0 };
const desk = { caseload: [], caseloadUnavailable: false, caseloadTruncated: false, caseUpdatesUnavailable: false,
  queue: [], queueCursor: null, queueTotal: 0, threads: [thread], threadsCursor: null, threadsTotal: 1,
  broadcasts: [], broadcastsCursor: null, broadcastsTotal: 0, formsInbox: [], formsCursor: null, formsTotal: 0,
  formTemplateVersions: [], kpis: { openRequests: 0, membersCovered: 1, awaitingReply: 1, broadcasts30d: 0 } };
const states = new Map();
const api = {
  loadDesk: async () => desk, loadRequests: async () => page, loadThreads: async () => ({ ...page, rows: [thread], total: 1 }),
  loadForms: async () => page, loadBroadcasts: async () => page,
  loadThreadMessages: async () => ({ messages: rows, earlierCursor: null, total: rows.length }),
  archiveStates: async () => ({ windowSize: 25, canArchive: false,
    states: [...states].map(([messageId, state]) => ({ messageId, state })) }),
  setArchived: async (messageId, archived) => {
    const state = archived ? 'archived' : 'restored'; states.set(messageId, state); return { messageId, state };
  },
  toggleReaction: async () => ({}), toggleSaved: async () => ({}), remind: async () => ({}),
};
const clock = { zones: { memberClock: { chapterId: 'fixture-chapter', timeZone: 'America/Denver' } }, ready: true };
createRoot(document.getElementById('root')).render(<LanguageProvider lang={lang}>
  <GroupTimeZonesProvider value={clock}><div className="sg-app" data-workspace-theme="union-ground" data-fern-layout="" style={{ minHeight: '100vh', padding: 'var(--sg-space-s16)' }}>
    <WorkspacePages view="steward" hat="steward" location={location.pathname + location.search} navigate={() => {}} menu={false} explainer={false} dues={false}>
      <StewardView data={{ member: { id: 'fixture-steward', initials: 'ES', chapterId: 'fixture-chapter' }, roles: ['steward'], events: [], product: { documents: [] } }} api={api} onNotice={() => {}} />
    </WorkspacePages>
  </div></GroupTimeZonesProvider>
</LanguageProvider>);
