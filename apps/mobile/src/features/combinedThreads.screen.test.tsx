// @vitest-environment jsdom
// Offline only: real tile row, request guards, screen and held G6 RPC adapter.
import { act, createElement as h, useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { syncResumeDraftContext } from '../lib/resumeDraftHolder';
import palette from '../theme/palette.json';
import { THREADS_COPY, threadLanding } from '../lib/nativeReplyThreads';
import { useReplyThreadLanding } from '../lib/useReplyThreadLanding';
import { isNativeChannelRootUnread } from '../lib/replyThreadUnread';
import { channelUnreadTargetPosts } from '../lib/conversationReadToggle';

const p = vi.hoisted(() => ({ person: 'person-a', org: 'org-a', chapter: 'chapter-a', role: 'steward', language: 'en' as 'en' | 'es',
  count: 2, calls: [] as Array<{ name: string; args: Record<string, unknown> }>, denied: false, failed: false, markFailed: false, demo: false, unavailableAfterMark: false,
  delayedClient: null as null | (() => Promise<void>), delayedRead: null as null | (() => Promise<void>),
  open: vi.fn(), push: vi.fn() }));
const root = (id: string, at: string) => ({ rootId: id, channelId: 'space-a', threadId: `thread-${id}`, channelName: 'Safety', channelNameEs: 'Seguridad',
  root: { id, body: `Root ${id}`, body_es: `Inicio ${id}`, author_name: 'Alex', created_at: '2026-12-01T12:00:00Z' },
  newestReply: { id: `reply-${id}`, body: 'Newest answer', body_es: 'Respuesta reciente', author_name: 'Dana', created_at: at },
  people: ['Alex', 'Dana'], replyCount: 3, unreadReplies: 2, lastActivityAt: at });
const newest = () => root('root-new', '2026-12-12T12:00:00Z');
const older = () => root('root-old', '2026-12-11T12:00:00Z');
const client = { rpc: async (name: string, args: Record<string, unknown> = {}) => {
  const owner=p.person;
  p.calls.push({ name, args });
  if (p.delayedRead) await p.delayedRead();
  if (p.denied) return { data: null, error: { code: '42501' } };
  if (p.failed) return { data: null, error: { code: '503' } };
  if (name === 'count_member_later') return {data: {inProgress: owner==='person-a'?7:11}, error: null};
  if (name === 'count_my_unread_reply_threads') return { data: owner==='person-a'?p.count:9, error: null };
  if (name === 'mark_reply_thread_read') {
    if (p.markFailed) return { data: null, error: { code: '503' } };
    p.count = 1; if (p.unavailableAfterMark) p.denied = true; return { data: null, error: null };
  }
  if (name === 'get_my_reply_thread_page') return { data: { parent: newest().root, replies: [newest().newestReply], count: 3, hasMore: false }, error: null };
  return { data: { items: args.p_after_id ? [older()] : [newest()], unreadCount: p.count, hasMore: !args.p_after_id,
    nextCursor: args.p_after_id ? null : { rootId: newest().rootId, lastActivityAt: newest().lastActivityAt } }, error: null };
} };
const app = () => ({ mode: p.person==='signed-out'?'signed-out':'authenticated', session: { user: { id: p.person }, access_token: 'fixture' }, organizationID: p.org,
  dashboard: { member: { id: p.person, chapterID: p.chapter, language: p.language } }, chosenStaffRole: p.role, authorizedRoles: ['steward', 'advisor'], memberLanguage: p.language, confirmedMembershipScope: [{organizationID:p.org, chapterID:p.chapter}],
  sharedDemoVisit: p.demo ? { key: 'local-visit' } : null });
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../state/AppProvider', () => ({ useApp: () => app() }));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../components/NativeMessageActions', () => ({ NativeMessageActions: ({ children }: { children: import('react').ReactNode }) => h('div', null, children) }));
vi.mock('./SavedPulseCharts', () => ({ LiveChartMessage: () => null }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: () => ({ ...stubSessionWriter(() => client, p.person),
  client: async () => { if (p.delayedClient) await p.delayedClient(); return client; },
  check: async () => p.unavailableAfterMark && p.denied ? 'unavailable' : 'current' }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'Pacific/Honolulu' }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => {} } }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => () => () => {} }));
const channelStore = { subscribe: () => () => {}, getVersion: () => 1, status: () => 'ready', channels: () => [] };
vi.mock('../data/useChannels', () => ({ useChannelStore: () => channelStore }));
vi.mock('../components/WorkflowActions', () => ({ WorkflowMessageActions: ({children}: {children: import('react').ReactNode}) => children }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: p.push }), useIsFocused: () => true, useFocusEffect: (effect: () => void) => useEffect(effect, [effect]) }));
import { ReplyThreadsScreen } from './ReplyThreadsScreen';
import { MessagesTileRow } from '../components/MessagesTileRow';
import { useMessagesHomeTiles } from './useMessagesHomeTiles';
import { MessageReplies } from '../components/MessageReplies';
import { useNativeReplyThreadReader } from '../lib/useNativeReplyThreadReader';


import { laterRoute } from '../lib/later';
import { useState, type ChangeEvent } from 'react';
let screen: Rendered | null = null;
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });
const Home = () => { const tiles=useMessagesHomeTiles(); return h('div', {'data-keys':tiles.filter(Boolean).map(t=>t!.key).join(',')}, h(MessagesTileRow,{tiles})); };
beforeEach(() => { p.person='person-a';p.org='org-a';p.chapter='chapter-a';p.role='steward';p.language='en';p.count=2;p.calls=[];p.denied=false;p.failed=false;p.demo=false;p.delayedRead=null;p.delayedClient=null;p.unavailableAfterMark=false;p.push.mockReset(); });
afterEach(async () => {await screen?.unmount();screen=null;syncResumeDraftContext({mode:'signed-out',session:null,organizationID:null});});
describe.each(['ios','android'] as const)('combined native %s', os => {
 it.each(['en','es'] as const)('registers each real hook once with independent counts and destinations (%s)', async language => {
  setPlatform(os);p.language=language;syncResumeDraftContext(app());screen=await render(h(Home));await settle();
  expect(screen.container.querySelector('[data-keys]')?.getAttribute('data-keys')).toBe('catchUp,threads,later');
  const tiles=[...screen.container.querySelectorAll('[data-testid^="messages-tile-"]')].filter(n=>n.getAttribute('data-testid')!=='messages-tile-row');
  expect(tiles.map(n=>n.getAttribute('data-testid'))).toEqual(['messages-tile-catchUp','messages-tile-threads','messages-tile-later']);
  expect(tiles.map(n=>n.textContent?.match(/^\d+/)?.[0])).toEqual(['0','2','7']);
  expect(p.calls.filter(c=>c.name==='count_my_unread_reply_threads')).toHaveLength(1);
  expect(p.calls.filter(c=>c.name==='count_member_later')).toHaveLength(1);
  for(const tile of tiles) await press(tile);
  expect(p.push.mock.calls.map(c=>c[0])).toEqual(['/catch-up','/threads','/later']);
  expect(tiles[1]?.textContent).toContain(THREADS_COPY[language].title);
 });
 it.each(['en','es'] as const)('publishes only the replacement owner counts after a scope change (%s)',async language=>{
  setPlatform(os);p.language=language;let release!:()=>void;const pending=new Promise<void>(r=>release=r);p.delayedRead=()=>pending;
  syncResumeDraftContext(app());screen=await render(h(Home));await settle();
  p.person='person-b';p.chapter='chapter-b';syncResumeDraftContext(app());await screen.rerender(h(Home));
  p.delayedRead=null;await act(async()=>release());await settle();
  expect(screen.container.querySelector('[data-testid="messages-tile-threads"]')?.textContent).toMatch(/^9/);
  expect(screen.container.querySelector('[data-testid="messages-tile-later"]')?.textContent).toMatch(/^11/);
  // Old and new owner responses complete together; old 2/7 cannot overwrite new 9/11.
 });
 it.each(['en','es'] as const)('hides the combined row after sign-out despite late counts (%s)',async language=>{
  setPlatform(os);p.language=language;let release!:()=>void;const pending=new Promise<void>(r=>release=r);p.delayedRead=()=>pending;
  syncResumeDraftContext(app());screen=await render(h(Home));await settle();
  p.person='signed-out';syncResumeDraftContext(app());await screen.rerender(h(Home));
  p.delayedRead=null;await act(async()=>release());await settle();
  expect(screen.container.querySelector('[data-testid="messages-tile-row"]')).toBeNull();
 });
 it.each(['en','es'] as const)('keeps Later exact-post separate from Threads reply intent and preserves a typed draft (%s)',async language=>{
  setPlatform(os);p.language=language;
  const later=laterRoute({id:'save-a',sourceKind:'channel',targetId:'thread-root-new',messageId:'root-new',author:'A',place:'X',sentAt:'2026-12-12',firstLine:'Root',firstLineEs:'Inicio'});
  expect(later).toBe('/channel/thread-root-new?post=root-new');expect(later).not.toMatch(/thread=|reply=/);
  const route=threadLanding(newest(),true);expect(route.params).toMatchObject({post:'root-new',thread:'1',reply:'1'});
  const compose=vi.fn();const open=vi.fn();const focus=vi.fn();
  function Landing({thread,ready}:{thread:boolean;ready:boolean}) {const [draft,setDraft]=useState('');useReplyThreadLanding({scope:'s',root:thread?'root-new':undefined,reply:thread,ready,closed:false,open,compose,focus});return h('input',{value:draft,onChange:(e:ChangeEvent<HTMLInputElement>)=>setDraft(e.target.value)});}
  screen=await render(h(Landing,{thread:false,ready:true}));expect(compose).not.toHaveBeenCalled();
  await screen.rerender(h(Landing,{thread:true,ready:true}));expect(compose).toHaveBeenCalledOnce();
  const input=screen.container.querySelector('input')!;await act(async()=>{const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!;setter.call(input,'Typed 🧵 borrador');input.dispatchEvent(new Event('input',{bubbles:true}));});
  await screen.rerender(h(Landing,{thread:true,ready:false}));await screen.rerender(h(Landing,{thread:true,ready:true}));
  expect(input.value).toBe('Typed 🧵 borrador');expect(compose).toHaveBeenCalledOnce();expect(focus).toHaveBeenCalledOnce();
 });
 it.each(['en','es'] as const)('retires a pending reply read when the channel source remounts for scope loss (%s)',async language=>{
  setPlatform(os);p.language=language;let release!:()=>void;const pending=new Promise<void>(r=>release=r);p.delayedRead=()=>pending;
  function Reader({rootID}:{rootID:string}) {const reader=useNativeReplyThreadReader({enabled:true,root:rootID,channel:'space-a',landedRoot:rootID});return h(MessageReplies,{...reader,sourceKind:'channel',targetID:'space-a',parentID:rootID,onClose:()=>{},onCompose:()=>{}});}
  syncResumeDraftContext(app());screen=await render(h(Reader,{key:'old',rootID:'root-new'}));await settle();
  p.person='person-b';p.chapter='chapter-b';syncResumeDraftContext(app());await screen.rerender(h('div',null,'Access unavailable'));
  p.delayedRead=null;await act(async()=>release());await settle();
  expect(screen.container.textContent).toBe('Access unavailable');expect(p.calls.some(c=>c.name==='mark_reply_thread_read')).toBe(false);
 });
});
