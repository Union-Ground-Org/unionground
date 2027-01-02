// @vitest-environment jsdom
import { act, createElement as h, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HatKey } from '../lib/hatFunctions';
import { render, type Rendered } from '../testing/reactNativeStandIn';
import type { NativeContextualPulse } from './ContextualPulseCard';

// Tooling ledger 1000 (#9314 demo QA): every phone demo visitor signs in as
// the same shared persona, and the reading-screen quick check asks the server
// to evaluate a prompt, which stores a Pulse event for that persona before the
// visitor answers. A demo visit now never evaluates, as its RSVPs and steward
// requests send nothing (#10141, #9827); a member's own account still asks.
const app = vi.hoisted(() => ({ sampleHat: null as HatKey | null }));
const service = vi.hoisted(() => ({ evaluate: vi.fn(), configuration: vi.fn() }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ memberLanguage: 'en', dashboard: null, sampleHat: app.sampleHat }) }));
vi.mock('../lib/useBusinessWriter', () => ({ useBusinessWriter: () => 'writer', useBusinessState: useState }));
vi.mock('../lib/useBusinessDraftState', () => ({ useBusinessDraftState: useState }));
vi.mock('../lib/businessWriteContinuation', () => ({ checkBusinessContinuation: async () => 'current' }));
vi.mock('../services/contextualPulse', () => ({
  evaluateNativePulse: service.evaluate,
  loadPulseConfiguration: service.configuration,
  markNativePulseSessionUsed: () => undefined,
  nativePulseSessionUsed: () => false,
  respondNativePulse: vi.fn(),
}));
// The engagement model reaches the web feature switches, which resolve the
// shared core from the repository root; read the same module from the package.

import { useNativeContextualPulse } from './ContextualPulseCard';

const seen: { pulse: NativeContextualPulse | null } = { pulse: null };
function Reader({ contextKey }: { contextKey: string }) {
  const pulse = useNativeContextualPulse(contextKey, true);
  seen.pulse = pulse;
  return h('div', null, pulse.prompt?.question ?? '');
}

let screen: Rendered | null = null;
beforeEach(() => {
  app.sampleHat = null;
  seen.pulse = null;
  service.evaluate.mockReset();
  service.configuration.mockReset();
  service.configuration.mockResolvedValue({ switches: { 'features.engagement_voice.contextual_pulses': true } });
  service.evaluate.mockResolvedValue({ eligible: true, eventId: 'event-1', question: 'Was this guide useful?', options: ['Yes', 'No'] });
});
afterEach(async () => { await screen?.unmount(); screen = null; });

const flush = async () => { for (let turn = 0; turn < 8; turn += 1) await Promise.resolve(); };
async function readToTheEnd(contextKey: string) {
  screen = await render(h(Reader, { contextKey }));
  await act(flush);
  await act(async () => { seen.pulse!.onScrollProgress(100); await flush(); });
}

describe.each(['rights.page', 'qa.detail'])('the %s quick check', (contextKey) => {
  it('asks the server and shows the question in a worker account', async () => {
    await readToTheEnd(contextKey);
    expect(service.evaluate).toHaveBeenCalledTimes(1);
    expect(screen!.container.textContent).toBe('Was this guide useful?');
  });

  it.each<HatKey>(['member', 'steward'])('stores no Pulse meeting during a %s demo visit', async (hat) => {
    app.sampleHat = hat;
    await readToTheEnd(contextKey);
    expect(service.configuration).not.toHaveBeenCalled();
    expect(service.evaluate).not.toHaveBeenCalled();
    expect(screen!.container.textContent).toBe('');
  });
});
