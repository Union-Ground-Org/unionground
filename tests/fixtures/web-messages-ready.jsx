// The real Messages page and Steward messages desk over a fictional server that
// can refuse a send, never answer it, or deliver a message (#15727).
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MessagesView } from '../../src/views/MessagesView.jsx';
import { StewardView } from '../../src/views/StewardView.jsx';
import { OpenWindowNotice } from '../../src/components/OpenWindowNotice.jsx';
import { Dialog } from '../../src/components/Dialog.jsx';
import { AltToast } from '../../src/alt/popups/AltToast.jsx';
import { WorkspacePages } from '../../src/components/WorkspacePages.jsx';
import { LanguageProvider, useLang } from '../../src/lib/LanguageContext.jsx';
import { GroupTimeZonesProvider } from '../../src/lib/groupTimeZones.js';
import { SharedChartProvider } from '../../src/lib/sharedChartContext.js';
import { createPreviewPulseApi } from '../../src/features/pulse/pulsePreview.js';
import '../../src/lib/i18n/allLanguages.js';
import '../../src/sg-tokens.css';
import '../../src/styles.css';
import '../../src/coordinator-theme.css';
import '../../src/motion.css';
import '../../src/popups.css';
import '../../src/fern-theme.css';

const params = new URLSearchParams(location.search);
const lang = params.get('lang') || 'en';
const alt = params.get('shell') === 'alt';
const desk = params.get('page') === 'steward';
const desktop = window.innerWidth >= 1024;
document.documentElement.lang = lang;
if (alt) {
  await import('../../src/alt/styles/design.css');
  await import('../../src/alt/styles/shell.css');
  await import('../../src/alt/styles/legacy-adapter.css');
  await import('../../src/alt/styles/messages.css');
  await import('../../src/alt/styles/popups.css');
}

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = n => new Date(Date.UTC(2026, 11, 1, 12, n)).toISOString();
const text = n => `Example message ${n}. The posted schedule for the night shift changed again without the notice the contract asks for.`;
const row = (n, kind = n % 2 ? 'member' : 'steward', body = text(n)) => ({
  id: id(n), conversation_id: 'conv-1', user_id: 'member-1', sender_kind: kind,
  sender_name: kind === 'steward' ? 'Example Steward' : 'Example Person', body, created_at: at(n), read_at: at(n), reactions: [], saved: false,
});
const COUNT = 14;
const EARLIER = 10;
const rows = Array.from({ length: COUNT }, (_, index) => row(EARLIER + index + 1));
// ?chart=on: the message before the newest is a chart shared from Pulse. Its figures come when the test says so (#8040).
const CHART = id(900);
if (params.get('chart') === 'on') rows[COUNT - 2] = row(EARLIER + COUNT - 1, 'steward', `[pulse-chart:${CHART}]`);
// ?chart=own: the newest message is a chart the reader sent, on either page. It is saved, and has a reminder.
const ownChart = params.get('chart') === 'own';
const CODE = `[pulse-chart:${CHART}]`;
if (ownChart) rows[COUNT - 1] = row(EARLIER + COUNT, desk ? 'steward' : 'member', CODE);
const kept = ownChart ? [{ id: 'kept-1', messageId: id(EARLIER + COUNT), sourceKind: 'private', available: true, preview: CODE, targetId: 'conv-1', savedAt: at(30), remindAt: at(50) }] : [];
let answerChart;
const figures = new Promise(resolve => { answerChart = resolve; });
const chartClient = { rpc: async () => {
  await figures;
  const [chart] = await createPreviewPulseApi().list('steward');
  return { data: { ...chart, id: CHART, title: 'Example chart', owned: false, scope: 'chapter', figures: { ...chart.figures, privacyFloor: 25 } }, error: null };
} };
window.answerChart = () => answerChart();
const earlier = Array.from({ length: EARLIER }, (_, index) => row(index + 1));
const peerRow = (n, sentByMe = n % 2 === 1, body = text(n)) => ({ id: id(100 + n), body, sentByMe, createdAt: at(n) });
// A member sees the newest 10 messages and a Steward the newest 25, as the server answers.
const archiveApi = (windowSize) => ({
  archiveStates: async () => ({ windowSize, canArchive: false, states: [] }),
  setArchived: async (messageId, archived) => ({ messageId, state: archived ? 'archived' : 'restored' }),
});
const windowed = params.get('window') === 'on';
const linked = params.get('message');
if (linked) history.replaceState(null, '', `/m/messages?conversation=conv-1&message=${id(Number(linked))}`);
else history.replaceState(null, '', desk ? '/m/steward/messages' : '/m/messages');

let mode = 'ok';
let next = 60;
const answer = async (value) => {
  await new Promise(resolve => { setTimeout(resolve, 30); });
  if (mode === 'refused') throw Object.assign(new Error('refused'), { code: '22023', details: 'no_steward_assigned' });
  if (mode === 'dropped') throw new TypeError('Failed to fetch');
  if (mode === 'gateway') throw Object.assign(new Error('upstream request timeout'), { status: 504 });
  if (mode === 'slow') throw Object.assign(new Error('Request timed out'), { name: 'TimeoutError' });
  return value;
};
const clock = { zones: { memberClock: { chapterId: 'chapter-1', timeZone: 'America/New_York' } }, ready: true };
const actions = () => <div className="connected-actions"><button type="button" className="connected-actions__trigger">Actions</button></div>;

// Keep one attachment send in flight across a return to the conversation.
const pendingItem = params.get('attachment') === 'pending' ? {
  scopeKey: 'fixture',
  items: async () => ({ items: [{ kind: 'task', id: 'task-1', title: 'Example schedule follow-up', status: 'todo' }], nextCursor: null }),
  cards: async () => ({ cards: [] }),
  send: () => { window.attachmentSends = (window.attachmentSends || 0) + 1; return new Promise(() => {}); },
} : null;

function Messages() {
  const [visit, setVisit] = useState(0);
  const [messages, setMessages] = useState(rows);
  const [peer, setPeer] = useState(() => ({
    available: true, code: 'UG-EXAMPLE', canRequest: true, incoming: [{ id: 'request-1', requesterName: 'Example Request', requesterInitials: 'ER', createdAt: at(3) }], outgoing: [],
    conversations: [{ id: 'peer-1', peerName: 'Example Colleague', peerInitials: 'EC', state: 'open', messages: Array.from({ length: COUNT }, (_, index) => peerRow(index + 1)) }],
  }));
  window.fixture = {
    reopen: () => {
      history.replaceState(null, '', '/m/messages?conversation=conv-1');
      setVisit(current => current + 1);
    },
    setMode: (value) => { mode = value; },
    arrive: (words) => { next += 1; const n = next;
      setMessages(current => [...current, row(n, 'steward', words)]);
      setPeer(current => ({ ...current, conversations: current.conversations.map(item => ({ ...item, messages: [...item.messages, peerRow(n, false, words)] })) })); },
  };
  const conversation = { id: 'conv-1', counterpartRole: 'steward', sender: 'Example Steward', initials: 'ES', preview: messages.at(-1).body, dateLabel: 'Dec 1', unread: 0, messages, earlierCursor: { createdAt: rows[0].created_at, id: rows[0].id } };
  async function send(_conversationId, body) {
    const n = next += 1;
    const pending = `pending-${n}`;
    setMessages(current => [...current, { ...row(n, 'member', body), id: pending, pending: true }]);
    try {
      await answer();
      setMessages(current => current.map(item => item.id === pending ? { ...item, id: id(n), pending: false } : item));
      return { messageId: id(n) };
    } catch (error) {
      setMessages(current => current.filter(item => item.id !== pending));
      throw error;
    }
  }
  return <MessagesView key={visit} alt={alt} desktop={desktop} staffAccess={Boolean(pendingItem)} conversationItemsApi={pendingItem}
    data={{ member: { id: 'member-1', fullName: 'Example Person', chapterId: 'chapter-1' }, conversations: [conversation], broadcasts: [], savedMessages: kept, messageReminders: kept,
      tasks: [{ id: 'task-1', title: 'Example task', status: 'open' }],
      taskMessages: Array.from({ length: COUNT }, (_, index) => ({ id: id(200 + index), taskId: 'task-1', senderId: 'colleague-1', recipientId: 'member-1', body: `Please bring the bínder ${index + 1}. The meeting room is booked for the whole afternoon.`, createdAt: at(index + 1) })),
      peerContact: peer, product: { spaces: [], documents: [] } }}
    onPeerContactChange={setPeer}
    peerContactApi={{ send: async (_id, body) => { const message = await answer({ ...peerRow(next += 1, true, body) }); return { message }; }, setBlock: async () => ({ state: 'blocked_by_viewer' }) }}
    messagingApi={{ ...(windowed ? archiveApi(10) : {}), loadEarlierPrivateMessages: async () => ({ messages: earlier, earlierCursor: null }), schedule: async () => answer({ id: 'scheduled-1' }) }}
    renderConnectedActions={actions}
    connectedReminders={<details className="connected-actions connected-reminders-disclosure"><summary>{lang === 'es' ? 'Todos los recordatorios' : 'All reminders'}</summary></details>}
    onSendMessage={send} onReadConversation={async () => null} onReadBroadcast={async () => null} onOpenTopics={() => {}} onNotice={() => {}} />;
}

const thread = { id: 'conv-1', memberName: 'Example Person', memberInitials: 'EP', preview: ownChart ? CODE : 'Example', updatedAt: at(24), awaitingReply: true };
const page = { rows: [], nextCursor: null, total: 0 };
let stored = rows;
const storedKeys = new Set();
const deskApi = {
  loadDesk: async () => ({ caseload: [], caseloadUnavailable: false, caseloadTruncated: false, caseUpdatesUnavailable: false,
    queue: [], queueCursor: null, queueTotal: 0, threads: [thread], threadsCursor: null, threadsTotal: 1,
    broadcasts: [], broadcastsCursor: null, broadcastsTotal: 0, formsInbox: [], formsCursor: null, formsTotal: 0,
    formTemplateVersions: [], kpis: { openRequests: 0, membersCovered: 1, awaitingReply: 1, broadcasts30d: 0 } }),
  loadRequests: async () => page, loadThreads: async () => ({ ...page, rows: [thread], total: 1 }),
  loadForms: async () => page, loadBroadcasts: async () => page,
  ...(windowed ? archiveApi(25) : {}),
  loadThreadMessages: async (_id, options) => {
    if (options?.cursor) return { messages: earlier, earlierCursor: null, total: stored.length + earlier.length };
    const cut = params.get('earlier') === 'on';
    return { messages: stored, earlierCursor: cut ? { createdAt: rows[0].created_at, id: rows[0].id } : null, total: stored.length + (cut ? earlier.length : 0) };
  },
  listContactNotes: async () => [], createContactNote: async () => ({}),
  // 'lost': the reply is stored and its answer never comes. Like the server, a
  // reply that comes again under the same key is the one already stored (#15782).
  reply: async (_id, body, operationKey) => {
    if (mode !== 'lost') await answer();
    if (!operationKey || !storedKeys.has(operationKey)) stored = [...stored, row(next += 1, 'steward', body)];
    storedKeys.add(operationKey);
    if (mode === 'lost') throw new TypeError('Failed to fetch');
    return {};
  },
  toggleReaction: async () => ({}), toggleSaved: async () => ({}), remind: async () => ({}),
};
function Desk() {
  window.fixture = { setMode: (value) => { mode = value; } };
  return <WorkspacePages view="steward" hat="steward" location={location.pathname} navigate={() => {}} menu={false} explainer={false} dues={false}>
    <StewardView data={{ member: { id: 'steward-1', initials: 'ES', chapterId: 'chapter-1' }, roles: ['steward'], events: [], product: { documents: [] } }} api={deskApi} onNotice={() => {}} />
  </WorkspacePages>;
}

// The alternate shell's own window, long enough to scroll, with a failure of its own.
function OwnWindow() {
  const [failure, setFailure] = useState('');
  useEffect(() => { window.failSave = setFailure; }, []);
  return <><AltToast notice={failure} failure onDismiss={() => setFailure('')} /><Dialog title="New case" onClose={() => {}}>
    {Array.from({ length: 14 }, (_, index) => <p key={index}><label>Field {index + 1} <input name={`field-${index + 1}`} /></label></p>)}
    <button type="button">Save the new case</button>
  </Dialog></>;
}

// The notice App.jsx draws above the page when a background refresh fails.
function RefreshNotice() {
  const { t } = useLang();
  const [failed, setFailed] = useState(false);
  useEffect(() => { window.failRefresh = setFailed; }, []);
  return failed && <OpenWindowNotice className="view-error" message={t('toast.reloadFailed')}>
    <button className="dialog-primary" type="button" onClick={() => setFailed(false)}>{t('app.tryAgain')}</button>
  </OpenWindowNotice>;
}

createRoot(document.getElementById('root')).render(<LanguageProvider lang={lang}>
  <GroupTimeZonesProvider value={clock}>
  <SharedChartProvider client={chartClient} hat="steward" scope="fixture">
    <div className={`sg-app${alt ? ' ugalt ug-has-tabbar' : ''}${desktop ? ' sg-app--desktop' : ''}`} data-workspace-theme="union-ground" data-fern-layout="" style={{ minHeight: '100vh' }}>
      <RefreshNotice />
      {params.get('page') === 'window' ? <OwnWindow /> : desk ? <Desk /> : <Messages />}
    </div>
  </SharedChartProvider>
  </GroupTimeZonesProvider>
</LanguageProvider>);
