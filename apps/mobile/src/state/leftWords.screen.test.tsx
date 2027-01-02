// @vitest-environment jsdom
// #16117 on the real AppProvider: half-written words outlive a return to the
// app, and an app whose screen Android ended with the last Back while the app
// itself went on (seen on Android 16). They never reach
// another person and end with a sign-out.
import * as harness from '../testing/lifecycleServer';
import '../testing/lifecycleMocks';
import { act, createElement as h, useState } from 'react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { render, type, type Rendered } from '../testing/reactNativeStandIn';

const { AppProvider, useApp } = await import('./AppProvider');
const { useLeftWords } = await import('../lib/leftWords');
const holder = await import('../lib/resumeDraftHolder');

const PERSON = '2b1d5d4e-0000-4000-8000-00000000000a';
const OTHER = '2b1d5d4e-0000-4000-8000-00000000000b';
const LOGIN = '6f1a2b3c-0000-4000-8000-0000000000a1';
let screen: Rendered | undefined;
let show: (open: boolean) => void;
let seen: ReturnType<typeof useApp> | null = null;
async function settle(rounds = 40) { await act(async () => { for (let i = 0; i < rounds; i += 1) { await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); } }); }

function Conversation() {
  const [text, setText] = useState('');
  useLeftWords<string>('test', text || null, (left) => setText(left ?? ''));
  return h('input', { value: text, onChange: (event: { target: { value: string } }) => setText(event.target.value) });
}
function Pages() {
  const app = useApp();
  const [open, setOpen] = useState(false);
  show = setOpen; seen = app;
  return open && app.dashboard ? h(Conversation) : h('p', null, 'Another page');
}
const field = () => screen!.container.querySelector('input');
const start = async () => { screen = await render(h(AppProvider, null, h(Pages))); await settle(); };
const end = async () => { await screen!.unmount(); screen = undefined; };
const open = async (value: boolean) => { await act(async () => { show(value); }); await settle(); };
async function awayAndBack() { await act(async () => { harness.setAppState('background'); }); await settle(5); await act(async () => { harness.setAppState('active'); }); await settle(); }
async function halfWritten() { await start(); await open(true); await type(field()!, 'Half a repl'); await open(false); }

beforeEach(() => { harness.reset(PERSON, LOGIN, 'password'); holder.syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null }); });
afterEach(async () => { await screen?.unmount(); screen = undefined; harness.appState.listeners.clear(); });

it.each([1, 3])('keeps half-written words through %s returns to the app on another page', async (returns) => {
  await halfWritten();
  for (let i = 0; i < returns; i += 1) await awayAndBack();
  expect(seen?.mode).toBe('authenticated');
  await open(true);
  expect(field()?.value).toBe('Half a repl');
});

it('keeps them when the app is opened again after its screen was ended', async () => {
  await halfWritten();
  for (let i = 0; i < 2; i += 1) { await end(); await start(); }
  expect(seen?.mode).toBe('authenticated');
  await open(true);
  expect(field()?.value).toBe('Half a repl');
});

it('never shows them to the person who signed in meanwhile', async () => {
  await halfWritten();
  await end();
  harness.reset(OTHER, '6f1a2b3c-0000-4000-8000-0000000000b2', 'password');
  await start();
  expect(seen?.session?.user.id).toBe(OTHER);
  await open(true);
  expect(field()?.value).toBe('');
  await end();
  harness.reset(PERSON, LOGIN, 'password');
  await start(); await open(true);
  expect(field()?.value).toBe('');
});

it('has dropped them when the same person signed in once more', async () => {
  await halfWritten();
  await end();
  harness.reset(PERSON, '6f1a2b3c-0000-4000-8000-0000000000c3', 'password');
  await start(); await open(true);
  expect(field()?.value).toBe('');
});
