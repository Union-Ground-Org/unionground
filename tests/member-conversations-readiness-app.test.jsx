import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { backend as offlineBackend } from './fixtures/memberConversationPages.js';
import { capturedAppClientFixture } from './helpers/capturedAppClientFixture.js';
import { App } from '../src/App.jsx';
import { catalogue } from '../src/lib/i18n.js';

const model = await vi.hoisted(async () => {
  const { createMemberBackendHarness } = await import('./helpers/memberBackendHarness.js');
  return { backend: createMemberBackendHarness(), live: null };
});
const originalFrom = model.backend.client.from;
vi.mock('../src/lib/supabase.js', async original => ({
  ...await original(), appBackendKind: 'live', hasAppBackend: true, appAuthStorageUnavailable: false,
  appSupabase: model.backend.client,
  createCapturedAppSessionRpcClient: () => capturedAppClientFixture(model.backend.client),
}));
vi.mock('../src/lib/memberSessionLoader.js', async original => {
  const implementation = await original();
  return { ...implementation, createMemberSessionLoader(...args) {
    let loader;
    const originalClient = model.backend.scopedClient(args[1], () => loader);
    const client = { ...originalClient, from(table) {
      return ['member_conversations', 'member_conversation_summaries', 'member_messages'].includes(table)
        ? model.live.client.from(table) : originalClient.from(table);
    } };
    loader = implementation.createMemberSessionLoader(client, args[1], { ...args[2], concurrency: 8 });
    model.backend.state.loader = loader;
    return loader;
  } };
});
beforeEach(() => {
  vi.stubEnv('MODE', 'authenticated-model');
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Global network disabled'); }));
  vi.stubGlobal('matchMedia', query => ({ matches: query.includes('min-width'), media: query, addEventListener() {}, removeEventListener() {} }));
  window.scrollTo = vi.fn(); localStorage.clear(); sessionStorage.clear();
  Object.assign(model.backend.state, { session: { user: model.backend.user('model-a'), access_token: 'model-token' },
    loader: null, pending: [], operations: [], hold: false, holdResource: null, fail: null, errors: {}, subscribers: [], namedSubscribers: {}, rows: {} });
  model.backend.client.from = table => ['member_conversations', 'member_conversation_summaries', 'member_messages'].includes(table)
    ? model.live.client.from(table) : originalFrom(table);
});
afterEach(() => { model.backend.state.loader?.dispose(); model.live?.loader.dispose(); model.backend.client.from = originalFrom; cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it.each([false, true].flatMap(alt => ['en', 'es'].map(lang => ({ alt, lang }))))('actual App blocks a warm incomplete zero and retries it, shell=$alt language=$lang', async ({ alt, lang }) => {
  const b = offlineBackend(1001, { userId: 'model-a', unread: [] }); model.live = b;
  model.backend.state.profiles = { 'model-a': { id: 'model-a', full_name: 'Model Member', first_name: 'Model', language: lang, chapter_id: 'chapter-model' } };
  window.history.replaceState({}, '', '/m/messages' + (alt ? '?shell=alt' : ''));
  render(<App />);
  const zero = catalogue[lang]['catchUp.buttonCount'].replace('{n}', '0');
  expect(await screen.findByRole('button', { name: zero }, { timeout: 10000 })).toBeInTheDocument();
  b.messages.push({ id: 'late-arrival', user_id: 'model-a', conversation_id: b.own.at(-1).id,
    sender_kind: 'steward', body: 'New late unread', created_at: b.own.at(-1).updated_at, read_at: null, redacted_at: null });
  b.setIntercept(call => call.table === 'member_conversations' && call.url.searchParams.has('id')
    ? new Response(JSON.stringify({ code: '42501', message: 'page refused' }), { status: 403, headers: { 'Content-Type': 'application/json' } }) : null);
  await act(async () => {
    model.backend.state.loader.invalidateResources(['table:member_conversations', 'table:member_conversation_summaries']);
    await expect(model.backend.state.loader.loadRoute('messages')).rejects.toMatchObject({ label: 'Conversations' });
  });
  expect(await screen.findByRole('heading', { name: catalogue[lang]['app.viewLoadFailedTitle'] })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: zero })).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: catalogue[lang]['catchUp.doneTitle'] })).not.toBeInTheDocument();
  b.setIntercept(null);
  fireEvent.click(screen.getByRole('button', { name: catalogue[lang]['app.tryAgain'] }));
  expect(await screen.findByRole('button', { name: catalogue[lang]['catchUp.buttonCount.one'] })).toBeInTheDocument();
  expect(model.backend.state.loader.stateForRoute('messages').status).toBe('loaded');
});

const layouts = [false, true].flatMap(alt => ['en', 'es'].map(lang => ({ alt, lang })));

function routeFixture(lang, conversationCount = 1) {
  const b = offlineBackend(conversationCount, { userId: 'model-a' }); model.live = b;
  model.backend.state.profiles = { 'model-a': { id: 'model-a', full_name: 'Route Reader', first_name: 'Route', language: lang, chapter_id: 'chapter-model' } };
  model.backend.state.rows['rpc:get_member_organization_configuration'] = { regionalFormats: { country: 'US' } };
  model.backend.state.rows['table:member_ballots'] = [{ id: 'saved-ballot', title: 'Saved route ballot', body: 'Saved voting data', active: true,
    closes_at: '2099-01-01T00:00:00Z', member_ballot_options: [{ id: 'yes', label: 'Yes', order_index: 0 }] }];
  model.backend.state.rows['table:member_cases'] = [{ id: 'saved-case', title: 'Saved route case', status: 'active', step: 1, updates: [], created_at: '2026-12-01T12:00:00Z' }];
  model.backend.state.rows['table:member_case_updates'] = [{ id: 'saved-note', case_id: 'saved-case', body: 'Saved route case note', created_at: '2026-12-02T12:00:00Z' }];
  model.backend.state.rows['table:member_rights_lessons'] = [{ id: 'weingarten', label: 'Weingarten', title: 'Representation', description: 'Saved route rights', steps: ['Saved route step'], script: 'Wait for representation', order_index: 0 }];
  return b;
}
async function navigateRoute(route, alt) {
  await act(async () => {
    window.history.pushState({}, '', (route === 'today' ? '/m' : '/m/' + route) + (alt ? '?shell=alt' : ''));
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
}

it.each(layouts.flatMap(layout => ['today', 'cases'].map(route => ({ ...layout, route }))))('actual App 10,001 cached pages leave $route usable and Messages strict through Retry, shell=$alt language=$lang', async ({ route, alt, lang }) => {
  const b = routeFixture(lang, 10001);
  window.history.replaceState({}, '', '/m/messages' + (alt ? '?shell=alt' : ''));
  render(<App />);
  const errorTitle = catalogue[lang]['app.viewLoadFailedTitle'];
  expect(await screen.findByRole('heading', { name: errorTitle }, { timeout: 10000 })).toBeInTheDocument();
  const ownReads = () => b.calls.filter(call => call.table === 'member_conversations');
  expect(ownReads()).toHaveLength(20);
  await navigateRoute(route, alt);
  expect((await screen.findAllByText(route === 'today' ? 'Saved route ballot' : 'Saved route case note', {}, { timeout: 10000 })).length).toBeGreaterThan(0);
  expect(model.backend.state.loader.stateForRoute(route).status).toBe('loaded');
  expect(ownReads()).toHaveLength(20);
  expect(b.calls.some(call => call.table === 'member_conversation_summaries')).toBe(false);
  await navigateRoute('messages', alt);
  expect(await screen.findByRole('heading', { name: errorTitle })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: catalogue[lang]['catchUp.buttonCount'].replace('{n}', '0') })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: catalogue[lang]['app.tryAgain'] }));
  expect(await screen.findByRole('heading', { name: errorTitle }, { timeout: 10000 })).toBeInTheDocument();
  b.setIntercept(call => call.table === 'member_conversations'
    ? new Response(JSON.stringify([b.own.at(-1)]), { status: 200, headers: { 'Content-Type': 'application/json' } }) : null);
  fireEvent.click(screen.getByRole('button', { name: catalogue[lang]['app.tryAgain'] }));
  expect(await screen.findByRole('button', { name: catalogue[lang]['catchUp.buttonCount.one'] }, { timeout: 10000 })).toBeInTheDocument();
  expect(model.backend.state.loader.stateForRoute('messages').status).toBe('loaded');
  expect(b.calls.some(call => call.method === 'PATCH')).toBe(false);
});
it.each(layouts.flatMap(layout => ['voting', 'numbers'].map(route => ({ ...layout, route }))))('actual App cold $route renders with conversations, shell=$alt language=$lang', async ({ route, alt, lang }) => {
  const b = routeFixture(lang);
  window.history.replaceState({}, '', '/m/' + route + (alt ? '?shell=alt' : ''));
  render(<App />);
  if (route === 'voting') expect(await screen.findByText('Saved route ballot', {}, { timeout: 10000 })).toBeInTheDocument();
  else expect(await screen.findByRole('heading', { name: alt
    ? catalogue[lang]['altTakePart.statsH1Lead'] + catalogue[lang]['altTakePart.statsH1Accent']
    : catalogue[lang]['reports.title'], level: 1 }, { timeout: 10000 })).toBeInTheDocument();
  expect(model.backend.state.loader.stateForRoute(route).status).toBe('loaded');
  expect(screen.queryByRole('heading', { name: catalogue[lang]['app.viewLoadFailedTitle'] })).not.toBeInTheDocument();
  expect(b.calls.some(call => call.table === 'member_conversation_summaries')).toBe(false);
});

it.each(layouts.flatMap(layout => ['today', 'cases', 'rights'].flatMap(route => ['refusal', 'null'].map(kind => ({ ...layout, route, kind })))))('actual App renders $route after a Messages summary $kind and recovers Messages on Retry, shell=$alt language=$lang', async ({ route, kind, alt, lang }) => {
  const b = routeFixture(lang);
  b.setIntercept(call => call.table === 'member_conversation_summaries'
    ? kind === 'null' ? new Response('null', { status: 200, headers: { 'Content-Type': 'application/json' } })
      : new Response(JSON.stringify({ code: '42501', message: 'summary refused' }), { status: 403, headers: { 'Content-Type': 'application/json' } }) : null);
  window.history.replaceState({}, '', '/m/messages' + (alt ? '?shell=alt' : ''));
  render(<App />);
  expect(await screen.findByRole('heading', { name: catalogue[lang]['app.viewLoadFailedTitle'] })).toBeInTheDocument();
  await navigateRoute(route, alt);
  if (route === 'rights') expect(await screen.findByText('Saved route step')).toBeInTheDocument();
  else expect((await screen.findAllByText(route === 'today' ? 'Saved route ballot' : 'Saved route case note')).length).toBeGreaterThan(0);
  expect(model.backend.state.loader.stateForRoute(route).status).toBe('loaded');
  expect(screen.queryByRole('heading', { name: catalogue[lang]['app.viewLoadFailedTitle'] })).not.toBeInTheDocument();
  await navigateRoute('messages', alt);
  expect(await screen.findByRole('heading', { name: catalogue[lang]['app.viewLoadFailedTitle'] })).toBeInTheDocument();
  b.setIntercept(null);
  fireEvent.click(screen.getByRole('button', { name: catalogue[lang]['app.tryAgain'] }));
  expect(await screen.findByRole('button', { name: catalogue[lang]['catchUp.buttonCount.one'] })).toBeInTheDocument();
  expect(model.backend.state.loader.stateForRoute('messages').status).toBe('loaded');
});

it.each(layouts)('actual App Voting refresh preserves its saved ballot and new steward metadata, shell=$alt language=$lang', async ({ alt, lang }) => {
  const b = routeFixture(lang);
  let first = true;
  b.setIntercept(call => call.table === 'member_conversations' && first
    ? new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } }) : null);
  window.history.replaceState({}, '', '/m/voting' + (alt ? '?shell=alt' : ''));
  render(<App />);
  expect(await screen.findByText('Saved route ballot')).toBeInTheDocument();
  first = false;
  await act(async () => { await model.backend.state.loader.loadRoute('voting', { force: true }); });
  await waitFor(() => expect(model.backend.state.loader.stateForRoute('voting').status).toBe('loaded'));
  expect(screen.getByText('Saved route ballot')).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: catalogue[lang]['app.viewLoadFailedTitle'] })).not.toBeInTheDocument();
  expect(b.calls.some(call => call.table === 'member_conversation_summaries')).toBe(false);
});

it.each(layouts)('actual App opens the exact older message and marks only its conversation, shell=$alt language=$lang', async ({ alt, lang }) => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const b = offlineBackend(1001, { userId, unread: [999, 1000] }); model.live = b;
  const ids = new Map(b.own.map((row, index) => [row.id, `22222222-2222-4222-8222-${String(index).padStart(12, '0')}`]));
  b.own.forEach(row => { row.id = ids.get(row.id); });
  b.messages.forEach((message, index) => {
    message.conversation_id = ids.get(message.conversation_id) ?? message.conversation_id;
    message.id = `33333333-3333-4333-8333-${String(index).padStart(12, '0')}`;
  });
  const target = b.own.at(-1);
  const targetMessage = b.messages.find(message => message.conversation_id === target.id);
  b.messages.push(...Array.from({ length: 1000 }, (_, index) => ({ id: `padding-${index}`, user_id: userId,
    conversation_id: b.own[0].id, sender_kind: 'steward', body: 'Newer already read', created_at: '2026-12-11T12:00:00Z', read_at: '2026-12-11T13:00:00Z' })));
  model.backend.state.session = { user: model.backend.user(userId), access_token: 'model-token' };
  model.backend.state.profiles = { [userId]: { id: userId, full_name: 'Model Member', first_name: 'Model', language: lang, chapter_id: 'chapter-model' } };
  model.backend.state.rows['rpc:get_connected_workflow_context'] = { available: true };
  window.history.replaceState({}, '', `/m/messages?conversation=${target.id}&message=${targetMessage.id}${alt ? '&shell=alt' : ''}`);
  render(<App />);
  expect(await screen.findByText(targetMessage.body, {}, { timeout: 10_000 })).toBeInTheDocument();
  expect(b.calls.some(call => call.table === 'member_messages' && call.url.searchParams.get('id') === `eq.${targetMessage.id}`)).toBe(true);
  expect(b.calls.some(call => call.method === 'PATCH' && call.url.searchParams.get('conversation_id') === `eq.${target.id}`)).toBe(true);
  expect(b.messages.find(message => message.conversation_id === b.own[999].id).read_at).toBeNull();
  expect(b.messages.find(message => message.user_id === 'foreign-member').read_at).toBeNull();
});

it.each(layouts)('actual App drops a delayed page across account replacement, shell=$alt language=$lang', async ({ alt, lang }) => {
  let release, entered;
  const gate = new Promise(resolve => { release = resolve; });
  const reached = new Promise(resolve => { entered = resolve; });
  const old = offlineBackend(1001, { userId: 'model-a' }); model.live = old;
  old.setIntercept(async call => { if (call.table === 'member_conversations' && call.url.searchParams.has('id')) { entered(); await gate; } });
  model.backend.state.profiles = {
    'model-a': { id: 'model-a', full_name: 'Old Reader', first_name: 'Old', language: lang, chapter_id: 'chapter-model' },
    'model-b': { id: 'model-b', full_name: 'New Reader', first_name: 'New', language: lang, chapter_id: 'chapter-model' },
  };
  window.history.replaceState({}, '', '/m/messages' + (alt ? '?shell=alt' : ''));
  render(<App />);
  await reached;
  const replacement = offlineBackend(1, { userId: 'model-b' });
  try {
    await act(async () => {
      model.live = replacement;
      model.backend.state.session = { user: model.backend.user('model-b'), access_token: 'new-token' };
      model.backend.state.auth('SIGNED_IN', model.backend.state.session);
    });
    expect(await screen.findByRole('button', { name: catalogue[lang]['catchUp.buttonCount.one'] })).toBeInTheDocument();
    await act(async () => { release(); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(screen.queryByText('Steward 1000')).not.toBeInTheDocument();
    expect(replacement.calls.some(call => call.method === 'PATCH')).toBe(false);
    expect(model.backend.state.loader.userId).toBe('model-b');
  } finally { release(); old.loader.dispose(); replacement.loader.dispose(); }
});
