import { createClient, type Session } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// REQ-UG-MOBILE-STORE-AGE-SIGNAL-20261016: the native 18 gate. In an
// app-store age-law state the card asks the store for its age signal when the
// person presses Accept, before the self-attested box counts; a store-reported
// minor is stopped there, and every other outcome leaves the existing
// attestation in charge. The mobile package tests in plain node with no React
// renderer (the NativeSessionsCard harness), so the card's own code runs
// against a synchronous useState/useEffect/useRef and stubbed primitives.
const runtime = vi.hoisted(() => {
  const state = {
    slots: [] as unknown[],
    index: 0,
    effects: [] as { deps: unknown[] | undefined; cleanup: (() => void) | void }[],
    effectIndex: 0,
  };
  return {
    state,
    useState<T>(initial: T) {
      const index = state.index++;
      if (index >= state.slots.length) state.slots[index] = initial;
      const set = (next: T | ((previous: T) => T)) => {
        state.slots[index] = typeof next === 'function'
          ? (next as (previous: T) => T)(state.slots[index] as T)
          : next;
      };
      return [state.slots[index] as T, set] as const;
    },
    useEffect(effect: () => (() => void) | void, deps?: unknown[]) {
      const index = state.effectIndex++;
      const previous = state.effects[index];
      const changed = !previous
        || previous.deps === undefined
        || deps === undefined
        || deps.length !== previous.deps.length
        || deps.some((value, position) => value !== previous.deps?.[position]);
      if (!changed) return;
      if (typeof previous?.cleanup === 'function') previous.cleanup();
      state.effects[index] = { deps, cleanup: effect() };
    },
    useCallback<T>(callback: T) {
      return callback;
    },
    useRef<T>(initial: T) {
      const index = state.index++;
      if (index >= state.slots.length) state.slots[index] = { current: initial };
      return state.slots[index] as { current: T };
    },
  };
});

const store = vi.hoisted(() => ({
  // `null` models a build without the native module (web, Expo Go).
  module: null as { requestAgeSignalAsync: () => Promise<unknown> } | null,
  request: vi.fn<() => Promise<unknown>>(),
}));
type LegalAcceptanceService = typeof import('../services/legalAcceptance');
const service = vi.hoisted(() => ({
  load: vi.fn<LegalAcceptanceService['loadLegalAcceptance']>(),
  record: vi.fn<LegalAcceptanceService['recordLegalAcceptance']>(),
  createCapturedClient: vi.fn<(session: Session, transport?: typeof fetch) => { rpc: unknown }>(),
  rpc: vi.fn(async (_name: string) => ({ data: { recorded: true }, error: null })),
  verifyPublication: vi.fn<() => Promise<void>>(),
}));
const auth = vi.hoisted(() => ({
  session: { user: { id: 'member-a' }, access_token: 'token-a' },
  current: { user: { id: 'member-a' }, access_token: 'token-a' } as { user: { id: string }; access_token: string } | null,
  memberLanguage: 'en',
}));
// A live project by default; the SAMPLE describe below pins the SAMPLE origin.
const backend = vi.hoisted(() => ({ config: { backendConfigured: true, supabaseUrl: 'https://live-project.example.test' } }));
vi.mock('../lib/config', () => ({ mobileConfig: backend.config }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ session: auth.session, memberLanguage: auth.memberLanguage }) }));
vi.mock('../services/supabase', () => ({
  getSupabaseClient: () => ({ auth: {
    getSession: async () => ({ data: { session: auth.current }, error: null }),
  } }),
  createCapturedSessionRpcClient: service.createCapturedClient,
}));
vi.mock('../lib/legalReleaseGate', () => ({
  publishVerifiedNativeTermsReceipt: async (operation: () => unknown) => {
    await service.verifyPublication();
    return { ran: true, result: operation() };
  },
}));

vi.mock('react', () => ({
  useCallback: runtime.useCallback,
  useEffect: runtime.useEffect,
  useLayoutEffect: runtime.useEffect,
  useRef: runtime.useRef,
  useState: runtime.useState,
}));
vi.mock('react-native', () => ({
  Linking: { openURL: vi.fn(async () => undefined) },
  Pressable: 'Pressable',
  StyleSheet: { create: <T,>(styles: T) => styles, hairlineWidth: 1 },
  View: 'View',
}));
// Each object is one press's answer, as the real hook takes it; the words, the
// waiting and both platforms are tested in cardFailureAnnouncements.screen.test.tsx.
let answered: unknown = null;
vi.mock('../lib/useAlertAnnouncement', () => ({
  useAlertAnnouncement: (message: string | undefined, attempt: unknown) => {
    if (message && attempt !== answered) spokenFailure(message);
    answered = attempt;
  },
}));
const spokenFailure = vi.fn();
vi.mock('./HomeAccountButton', () => ({ HomeAccountButton: 'Button' }));
vi.mock('../components/ui', () => ({ Body: 'Body', Button: 'Button', Card: 'Card', Heading: 'Heading' }));
vi.mock('../components/ResidenceAgeFields', () => ({ ResidenceAgeFields: 'ResidenceAgeFields' }));
vi.mock('../theme/ThemeProvider', () => ({
  useTheme: () => ({ border: '#ccc', destructive: '#b00020', input: '#fff', primary: '#004' }),
}));
vi.mock('../theme/tokens', () => ({ minimumTouchTarget: 48, radii: { sm: 4, md: 8 }, spacing: { sm: 8 } }));
vi.mock('../services/legalAcceptance', () => ({
  loadLegalAcceptance: service.load,
  recordLegalAcceptance: service.record,
}));
// A named alias rather than an inline `typeof import(...)` type argument: the
// security lane's semgrep parser stops at that form and fails the scan.
type LegalAcceptanceCopy = typeof import('../lib/legalAcceptance');
vi.mock('../lib/legalAcceptance', async (importOriginal) => ({
  ...(await importOriginal<LegalAcceptanceCopy>()),
  // Home asks only when the server's material-change flag says so; this
  // harness holds that answer fixed so the form is on screen.
  legalAcceptanceRequirement: () => ({ reacceptanceRequired: true, instruments: ['terms-of-use'] }),
}));
vi.mock('../../modules/store-age-signal/src/StoreAgeSignalModule', () => ({
  get default() { return store.module; },
}));

const { LegalAcceptanceCard } = await import('./LegalAcceptanceCard');
const {
  LEGAL_ACCEPTANCE_ACTION,
  LEGAL_ACCEPTANCE_FAILED,
  LEGAL_ACCEPTANCE_REQUIRED,
  LEGAL_ACCEPTANCE_STORE_BLOCKED,
  LEGAL_ACCEPTANCE_STORE_CHECKING,
  legalAcceptanceCopy,
  legalAcceptanceVersions,
} = await import('../lib/legalAcceptance');

type Node = { type: unknown; props: Record<string, unknown> & { children?: unknown } };

function nodes(root: unknown): Node[] {
  if (Array.isArray(root)) return root.flatMap(nodes);
  if (typeof root !== 'object' || root === null) return [];
  const node = root as Node;
  if (!('props' in node)) return [];
  return [node, ...nodes(node.props.children)];
}

function render(props: { language?: string | null } = {}): unknown {
  runtime.state.index = 0;
  runtime.state.effectIndex = 0;
  return LegalAcceptanceCard(props);
}

function text(tree: unknown): string {
  return nodes(tree)
    .flatMap((node) => (typeof node.props.children === 'string' ? [node.props.children] : []))
    .join(' | ');
}

function acceptButton(tree: unknown): Node | undefined {
  return nodes(tree).find((node) => node.type === 'Button');
}

// #15142: the button an unconfirmed acceptance offers to read the saved status.
function checkAgainButton(tree: unknown): Node | undefined {
  return nodes(tree).find((node) => node.type === 'Button' && node.props.label === 'Check again');
}

async function pressCheckAgain(tree: unknown): Promise<unknown> {
  const button = checkAgainButton(tree);
  expect(button, 'the Check again button').toBeTruthy();
  (button!.props.onPress as () => void)();
  await settle();
  return render();
}

function fields(tree: unknown): Node {
  const found = nodes(tree).find((node) => node.type === 'ResidenceAgeFields');
  expect(found).toBeTruthy();
  return found as Node;
}

function consentBox(tree: unknown): Node {
  const found = nodes(tree).find((node) => node.type === 'Pressable' && node.props.accessibilityRole === 'checkbox');
  expect(found).toBeTruthy();
  return found as Node;
}

async function settle(): Promise<void> {
  for (let i = 0; i < 24; i++) await Promise.resolve();
}

// Chooses a state and, when asked, ticks both boxes, re-rendering as the real
// fields and checkbox would make the card re-render.
async function fillIn(residence: string, { tick = true } = {}): Promise<unknown> {
  await settle();
  let tree = render();
  (fields(tree).props.onResidenceState as (code: string) => void)(residence);
  tree = render();
  if (tick) {
    (fields(tree).props.onAgeAttested as (value: boolean) => void)(true);
    (consentBox(tree).props.onPress as () => void)();
    tree = render();
  }
  return tree;
}

async function pressAccept(tree: unknown): Promise<unknown> {
  const button = acceptButton(tree);
  expect(button, 'the Accept button').toBeTruthy();
  const pressed = (button as Node).props.onPress as () => void;
  pressed();
  await settle();
  return render();
}

const shared = (lower: number | null, upper: number | null) => ({ platform: 'ios', status: 'shared', lower, upper, source: 'test' });

beforeEach(() => {
  spokenFailure.mockClear();
  answered = null;
  backend.config.supabaseUrl = 'https://live-project.example.test';
  auth.session = { user: { id: 'member-a' }, access_token: 'token-a' };
  auth.current = auth.session;
  auth.memberLanguage = 'en';
  runtime.state.slots = [];
  runtime.state.effects = [];
  store.request.mockReset();
  store.module = { requestAgeSignalAsync: store.request };
  service.load.mockReset();
  service.load.mockImplementation(async (session) => ({ versions: session ? legalAcceptanceVersions() : {}, acceptedAt: null }));
  service.record.mockReset();
  service.record.mockResolvedValue('recorded');
  service.createCapturedClient.mockReset().mockReturnValue({ rpc: service.rpc });
  service.rpc.mockReset();
  service.rpc.mockResolvedValue({ data: { recorded: true }, error: null });
  service.verifyPublication.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

describe('consent ownership during publication verification', () => {
  it.each(['unmount', 'refresh', 'replace'])('sends no consent after %s before publication verification completes', async (interruption) => {
    const actual = await vi.importActual<LegalAcceptanceService>('../services/legalAcceptance');
    service.record.mockImplementationOnce(actual.recordLegalAcceptance);
    let verify = () => {};
    service.verifyPublication.mockReturnValueOnce(new Promise<void>((resolve) => { verify = resolve; }));
    await pressAccept(await fillIn('NY'));
    expect(service.verifyPublication).toHaveBeenCalledOnce();
    expect(service.rpc).not.toHaveBeenCalled();

    if (interruption === 'unmount') {
      for (const effect of runtime.state.effects) effect.cleanup?.();
    } else {
      // Shared Auth may change before React has rendered the new session.
      auth.current = { user: { id: interruption === 'refresh' ? 'member-a' : 'member-b' }, access_token: 'token-b' };
    }
    verify();
    await settle();
    expect(service.rpc).not.toHaveBeenCalled();
  });

  it('records when uninterrupted and reads the saved versions with the originating session', async () => {
    const actual = await vi.importActual<LegalAcceptanceService>('../services/legalAcceptance');
    service.record.mockImplementationOnce(actual.recordLegalAcceptance);
    const after = await pressAccept(await fillIn('NY'));
    expect(service.rpc).toHaveBeenCalledExactlyOnceWith('record_legal_acceptance', {
      p_versions: legalAcceptanceVersions(), p_residence_state: 'NY', p_age_attested: true,
    });
    expect(service.load).toHaveBeenLastCalledWith(auth.session);
    expect(text(after)).not.toContain('Check again to see whether it was.');
  });

  it.each(['refresh', 'sign-out'])('keeps acceptance unconfirmed after %s during the write', async (interruption) => {
    const actual = await vi.importActual<LegalAcceptanceService>('../services/legalAcceptance');
    service.record.mockImplementationOnce(actual.recordLegalAcceptance);
    service.rpc.mockImplementationOnce(async () => {
      auth.current = interruption === 'refresh' ? { user: { id: 'member-a' }, access_token: 'token-b' } : null;
      return { data: { recorded: true }, error: null };
    });
    const after = await pressAccept(await fillIn('NY'));
    expect(service.rpc).toHaveBeenCalledOnce();
    expect(service.load).toHaveBeenCalledExactlyOnceWith();
    expect(text(after)).toContain("We couldn't confirm whether your acceptance was saved. Check again to see whether it was.");
    expect(acceptButton(after)?.props.disabled).toBe(true);
    auth.current = auth.session;
    await pressAccept(after);
    expect(service.record).toHaveBeenCalledOnce();
  });

  it.each(['before response', 'after response'])('handles a lost reply %s', async (phase) => {
    const actual = await vi.importActual<LegalAcceptanceService>('../services/legalAcceptance');
    let receipt: Promise<unknown> = Promise.resolve();
    service.record.mockImplementation((...args) => {
      const attempt = actual.recordLegalAcceptance(...args);
      receipt = attempt;
      return attempt;
    });
    const transport = vi.fn(async () => {
      const failure = new Error('Network request failed');
      if (phase === 'before response') throw failure;
      const reply = new Response(null, { status: 200 });
      vi.spyOn(reply, 'text').mockRejectedValue(failure);
      return reply;
    });
    vi.stubGlobal('fetch', transport);
    service.createCapturedClient.mockImplementation((session, fetch) => createClient(
      backend.config.supabaseUrl, 'test-publishable-key', { accessToken: async () => session.access_token, global: { fetch } },
    ));
    const before = await fillIn('NY');
    service.load.mockResolvedValueOnce({ versions: {}, acceptedAt: null });
    await pressAccept(before);
    await receipt;
    await settle();
    const after = render();
    expect(transport).toHaveBeenCalledOnce();
    // #15142: a request with no answer may have been recorded, so it is
    // unconfirmed in both phases: the saved status is read first and nothing is
    // sent again until it answers.
    expect(service.load).toHaveBeenLastCalledWith(auth.session);
    expect(text(after)).toContain("We couldn't confirm whether your acceptance was saved. Check again to see whether it was.");
    expect(text(after)).not.toContain(LEGAL_ACCEPTANCE_FAILED);
    const unsure = "We couldn't confirm whether your acceptance was saved. Check again to see whether it was.";
    expect(spokenFailure).toHaveBeenCalledExactlyOnceWith(unsure);
    expect(acceptButton(after)?.props.disabled).toBe(true);
    await pressAccept(after);
    expect(transport).toHaveBeenCalledOnce();
    if (phase === 'before response') {
      // Check again: the saved status answers that nothing was saved, so the
      // person can accept again, and that acceptance is recorded.
      service.load.mockResolvedValueOnce({ versions: {}, acceptedAt: null });
      const checked = await pressCheckAgain(render());
      expect(text(checked)).toContain(LEGAL_ACCEPTANCE_FAILED);
      expect(spokenFailure.mock.calls).toEqual([[unsure], [LEGAL_ACCEPTANCE_FAILED]]);
      expect(nodes(checked).some((node) => node.props.accessibilityLiveRegion === 'polite')).toBe(false);
      expect(acceptButton(checked)?.props.disabled).toBe(false);
      expect(checkAgainButton(checked)).toBeUndefined();
      transport.mockResolvedValueOnce(new Response(JSON.stringify({ recorded: true }), { status: 200 }));
      await pressAccept(checked);
      await receipt;
      await settle();
      expect(transport).toHaveBeenCalledTimes(2);
      expect(text(render())).not.toContain(LEGAL_ACCEPTANCE_FAILED);
    } else {
      // Check again: the saved status has the acceptance, so the card completes
      // without sending it again.
      service.load.mockResolvedValueOnce({ versions: legalAcceptanceVersions(), acceptedAt: '2026-12-20T22:40:00Z' });
      const checked = await pressCheckAgain(render());
      expect(text(checked)).not.toContain('Check again to see whether it was.');
      expect(transport).toHaveBeenCalledOnce();
    }
  });
});

describe('a legal acceptance with no answer (#15142)', () => {
  // The captured client's transport as authFetch's bound builds it: the
  // 90-second race rejects while the request it raced is still pending.
  async function acceptIntoTheBound(): Promise<{ transport: ReturnType<typeof vi.fn>; after: unknown }> {
    const actual = await vi.importActual<LegalAcceptanceService>('../services/legalAcceptance');
    let receipt: ReturnType<typeof actual.recordLegalAcceptance> = Promise.resolve('failed');
    service.record.mockImplementation((...args) => { receipt = actual.recordLegalAcceptance(...args); return receipt; });
    const transport = vi.fn(() => new Promise<Response>(() => undefined));
    service.createCapturedClient.mockImplementation((session, fetch) => createClient(
      backend.config.supabaseUrl, 'test-publishable-key', { accessToken: async () => session.access_token, global: {
        fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise.race([(fetch ?? globalThis.fetch)(input, init), Promise.reject(new TypeError('Network request timed out'))]),
      } },
    ));
    vi.stubGlobal('fetch', transport);
    const before = await fillIn('NY');
    service.load.mockResolvedValueOnce({ versions: {}, acceptedAt: null });
    await pressAccept(before);
    await receipt;
    await settle();
    return { transport, after: render() };
  }

  it('shows an acceptance the 90-second bound ended as unconfirmed, never failed', async () => {
    const { transport, after } = await acceptIntoTheBound();
    expect(transport).toHaveBeenCalledOnce();
    expect(text(after)).toContain("We couldn't confirm whether your acceptance was saved. Check again to see whether it was.");
    expect(text(after)).not.toContain(LEGAL_ACCEPTANCE_FAILED);
    expect(acceptButton(after)?.props.disabled).toBe(true);
  });

  it("keeps Check again working after the same person's token refreshes", async () => {
    const { after } = await acceptIntoTheBound();
    auth.session = { user: { id: 'member-a' }, access_token: 'token-b' };
    auth.current = auth.session;
    render();
    service.load.mockResolvedValueOnce({ versions: legalAcceptanceVersions(), acceptedAt: '2026-12-20T23:10:00Z' });
    const checked = await pressCheckAgain(render());
    expect(service.load).toHaveBeenLastCalledWith(auth.session);
    expect(text(checked)).not.toContain('Check again to see whether it was.');
    expect(checkAgainButton(checked)).toBeUndefined();
    void after;
  });
});

describe('a store-reported minor in an age-law state', () => {
  it('is stopped at Accept with the refusal in place of the button and nothing recorded', async () => {
    store.request.mockResolvedValue(shared(13, 15));
    const tree = await pressAccept(await fillIn('TX'));
    expect(text(tree)).toContain(LEGAL_ACCEPTANCE_STORE_BLOCKED);
    expect(acceptButton(tree)).toBeUndefined();
    // The refusal names the state the person chose, so the fields stay usable
    // for correcting it once the read has settled.
    expect(fields(tree).props.disabled).toBe(false);
    const alert = nodes(tree).find((node) => node.props.testID === 'legal-acceptance-store-blocked');
    // Said through the shared way, so the line itself is no live region.
    expect(alert?.props.accessibilityLiveRegion).toBeUndefined();
    expect(spokenFailure).toHaveBeenCalledExactlyOnceWith(LEGAL_ACCEPTANCE_STORE_BLOCKED);
    expect(service.record).not.toHaveBeenCalled();
    expect(store.request).toHaveBeenCalledTimes(1);
  });

  it('is stopped before the boxes are even considered', async () => {
    store.request.mockResolvedValue(shared(null, 16));
    const tree = await pressAccept(await fillIn('CA', { tick: false }));
    expect(text(tree)).toContain(LEGAL_ACCEPTANCE_STORE_BLOCKED);
    expect(text(tree)).not.toContain(LEGAL_ACCEPTANCE_REQUIRED);
    expect(service.record).not.toHaveBeenCalled();
  });

  it('reads the card and store-age refusal in Spanish when the worker language is Spanish', async () => {
    store.request.mockResolvedValue(shared(13, 15));
    await settle();
    let tree = render({ language: 'es' });
    expect(text(tree)).toContain(legalAcceptanceCopy('es').title);
    expect(acceptButton(tree)?.props.label).toBe(legalAcceptanceCopy('es').action);
    (fields(tree).props.onResidenceState as (code: string) => void)('AL');
    tree = render({ language: 'es' });
    ((acceptButton(tree) as Node).props.onPress as () => void)();
    await settle();
    tree = render({ language: 'es' });
    expect(text(tree)).toContain(legalAcceptanceCopy('es').storeBlocked);
    expect(text(tree)).toContain('indica una edad menor de 18 años');
    expect(text(tree)).not.toContain(LEGAL_ACCEPTANCE_STORE_BLOCKED);
  });

  it('is released by choosing another state, which falls back to the self-attestation', async () => {
    store.request.mockResolvedValue(shared(13, 15));
    let tree = await pressAccept(await fillIn('TX'));
    expect(acceptButton(tree)).toBeUndefined();
    (fields(tree).props.onResidenceState as (code: string) => void)('NY');
    tree = render();
    expect(acceptButton(tree)).toBeTruthy();
    expect(text(tree)).not.toContain(LEGAL_ACCEPTANCE_STORE_BLOCKED);
  });
});

describe('every other outcome leaves the self-attested rule in charge', () => {
  it('records a store-reported adult once the boxes are ticked, asking the store once across a retry', async () => {
    store.request.mockResolvedValue(shared(18, null));
    service.record.mockResolvedValueOnce('failed');
    let tree = await pressAccept(await fillIn('TX'));
    expect(service.record).toHaveBeenCalledWith(expect.any(Object), 'TX', true, auth.session, expect.any(Function));
    expect(acceptButton(tree)).toBeTruthy();
    tree = await pressAccept(tree);
    expect(service.record).toHaveBeenCalledTimes(2);
    expect(store.request).toHaveBeenCalledTimes(1);
    expect(text(tree)).not.toContain(LEGAL_ACCEPTANCE_STORE_BLOCKED);
  });

  it('still requires both boxes when the signal is unavailable, declined or indeterminate', async () => {
    for (const answer of [
      { platform: 'android', status: 'unavailable', error: 'play-services-missing' },
      { platform: 'ios', status: 'declined' },
      shared(16, 20),
    ]) {
      runtime.state.slots = [];
      runtime.state.effects = [];
      store.request.mockReset();
      store.request.mockResolvedValue(answer);
      service.record.mockClear();
      const tree = await pressAccept(await fillIn('UT', { tick: false }));
      expect(text(tree)).toContain(LEGAL_ACCEPTANCE_REQUIRED);
      expect(nodes(tree).some((node) => node.props.accessibilityLiveRegion === 'polite')).toBe(false);
      expect(text(tree)).not.toContain(LEGAL_ACCEPTANCE_STORE_BLOCKED);
      expect(acceptButton(tree)).toBeTruthy();
      expect(service.record).not.toHaveBeenCalled();
    }
  });

  it('falls back to the self-attestation when the native module is missing', async () => {
    store.module = null;
    const tree = await pressAccept(await fillIn('LA'));
    expect(service.record).toHaveBeenCalledWith(expect.any(Object), 'LA', true, auth.session, expect.any(Function));
    expect(text(tree)).not.toContain(LEGAL_ACCEPTANCE_STORE_BLOCKED);
    expect(store.request).not.toHaveBeenCalled();
  });

  it('never asks the store outside the age-law states', async () => {
    store.request.mockResolvedValue(shared(13, 15));
    await pressAccept(await fillIn('NY'));
    expect(store.request).not.toHaveBeenCalled();
    expect(service.record).toHaveBeenCalledWith(expect.any(Object), 'NY', true, auth.session, expect.any(Function));
  });

  it('says it is checking the store while the read is in flight and locks the form meanwhile', async () => {
    //  / on #4776: the store read is an await inside the
    // accept callback, which closes over the state and the boxes, so the
    // controls are disabled until it answers.
    let answer: (value: unknown) => void = () => undefined;
    store.request.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const before = await fillIn('TX');
    ((acceptButton(before) as Node).props.onPress as () => void)();
    await settle();
    const during = render();
    expect(acceptButton(during)?.props.label).toBe(LEGAL_ACCEPTANCE_STORE_CHECKING);
    expect(acceptButton(during)?.props.disabled).toBe(true);
    expect(fields(during).props.disabled).toBe(true);
    expect(consentBox(during).props.disabled).toBe(true);
    answer(shared(21, null));
    await settle();
    const after = render();
    expect(acceptButton(after)?.props.label).toBe(LEGAL_ACCEPTANCE_ACTION);
    expect(fields(after).props.disabled).toBe(false);
    expect(service.record).toHaveBeenCalledTimes(1);
  });

  it('drops a store answer that arrives after the state was changed during the read', async () => {
    // Belt and braces behind the disabled controls: a residence edit that
    // still lands mid-read means the answer belongs to a state no longer on
    // the form, so nothing is blocked and nothing is recorded for it.
    let answer: (value: unknown) => void = () => undefined;
    store.request.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    let tree = await fillIn('TX');
    ((acceptButton(tree) as Node).props.onPress as () => void)();
    await settle();
    tree = render();
    (fields(tree).props.onResidenceState as (code: string) => void)('CA');
    answer(shared(13, 15));
    await settle();
    tree = render();
    expect(service.record).not.toHaveBeenCalled();
    expect(text(tree)).not.toContain(LEGAL_ACCEPTANCE_STORE_BLOCKED);
    expect(acceptButton(tree)).toBeTruthy();
    // The next Accept asks the store again for the state now chosen.
    store.request.mockResolvedValue(shared(13, 15));
    tree = await pressAccept(tree);
    expect(store.request).toHaveBeenCalledTimes(2);
    expect(text(tree)).toContain(LEGAL_ACCEPTANCE_STORE_BLOCKED);
  });

  it.each(['member-b', 'same-user-new-session', 'signed-out'])('does not record old consent after Auth changes to %s during the store read', async (replacement) => {
    let answer: (value: unknown) => void = () => undefined;
    store.request.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const tree = await fillIn('TX');
    ((acceptButton(tree) as Node).props.onPress as () => void)();
    await settle();
    // Auth can install a replacement before React renders it. The operation
    // must check Auth itself, not just the session from the last render.
    auth.current = replacement === 'signed-out' ? null : {
      user: { id: replacement === 'member-b' ? 'member-b' : 'member-a' }, access_token: 'token-b',
    };
    answer(shared(21, null));
    await settle();
    expect(service.record).not.toHaveBeenCalled();
    const after = render();
    const retry = "We couldn't confirm your session. Check your connection and try again.";
    if (replacement === 'same-user-new-session') {
      expect(nodes(after).some((node) => node.props.accessibilityRole === 'alert' && node.props.children === retry)).toBe(true);
      expect(acceptButton(after)?.props.disabled).toBe(false);
    } else {
      expect(text(after)).not.toContain(retry);
    }
  });

  it('explains a refresh before sending consent in the worker’s language', async () => {
    auth.memberLanguage = 'es';
    const before = await fillIn('NY');
    auth.current = { user: { id: 'member-a' }, access_token: 'token-b' };
    const after = await pressAccept(before);
    expect(service.record).not.toHaveBeenCalled();
    expect(text(after)).toContain('No pudimos confirmar tu sesión. Comprueba tu conexión y vuelve a intentarlo.');
    expect(fields(after).props.residenceState).toBe('NY');
    expect(acceptButton(after)?.props.disabled).toBe(false);
  });

  it('distinguishes an unconfirmed result from a refusal after consent was sent', async () => {
    const before = await fillIn('NY');
    service.record.mockImplementationOnce(async () => {
      auth.session = { user: { id: 'member-a' }, access_token: 'token-b' };
      auth.current = auth.session;
      render();
      return 'recorded';
    });
    const after = await pressAccept(before);
    expect(service.record).toHaveBeenCalledTimes(1);
    expect(text(after)).toContain("We couldn't confirm whether your acceptance was saved. Check again to see whether it was.");
    expect(acceptButton(after)?.props.disabled).toBe(true);
  });

  it('explains an interrupted status read in Spanish even when the read returns the saved versions', async () => {
    auth.memberLanguage = 'es';
    const before = await fillIn('NY');
    service.load.mockImplementationOnce(async () => {
      auth.session = { user: { id: 'member-a' }, access_token: 'token-b' };
      auth.current = auth.session;
      render();
      return { versions: legalAcceptanceVersions(), acceptedAt: null };
    });
    const after = await pressAccept(before);
    expect(text(after)).toContain('No pudimos confirmar si se guardó tu aceptación. Vuelve a comprobarlo para saber si se guardó.');
    expect(acceptButton(after)?.props.disabled).toBe(true);
  });

  it('keeps the interrupted result off a replacement account', async () => {
    const before = await fillIn('NY');
    service.record.mockImplementationOnce(async () => {
      auth.session = { user: { id: 'member-b' }, access_token: 'token-b' };
      auth.current = auth.session;
      render();
      return 'recorded';
    });
    const after = await pressAccept(before);
    expect(text(after)).not.toContain('Restart Union Ground');
    expect(fields(after).props.residenceState).toBe('');
  });

  it('does not record consent when the card unmounts during the store read', async () => {
    let answer: (value: unknown) => void = () => undefined;
    store.request.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const tree = await fillIn('TX');
    ((acceptButton(tree) as Node).props.onPress as () => void)();
    await settle();
    for (const effect of runtime.state.effects) effect.cleanup?.();
    answer(shared(21, null));
    await settle();
    expect(service.record).not.toHaveBeenCalled();
  });

  it('requires fresh consent and a fresh store answer when a mounted card changes account', async () => {
    store.request.mockResolvedValueOnce(shared(21, null)).mockResolvedValueOnce(shared(13, 15));
    await pressAccept(await fillIn('TX'));
    expect(service.record).toHaveBeenCalledTimes(1);
    auth.session = { user: { id: 'member-b' }, access_token: 'token-b' };
    auth.current = auth.session;
    render();
    await settle();
    const replacement = render();
    expect(fields(replacement).props.residenceState).toBe('');
    expect(fields(replacement).props.ageAttested).toBe(false);
    expect((consentBox(replacement).props.accessibilityState as { checked: boolean }).checked).toBe(false);
    const blocked = await pressAccept(await fillIn('TX'));
    expect(store.request).toHaveBeenCalledTimes(2);
    expect(service.record).toHaveBeenCalledTimes(1);
    expect(text(blocked)).toContain(LEGAL_ACCEPTANCE_STORE_BLOCKED);
  });
});

// BUG-UG-SAMPLE-ACCOUNTS-ASKED-TO-ACCEPT-TERMS-20261029. "NO TERMS FOR SAMPLE. SAMPLE HAS NO REAL USERS". The
// harness holds the material-change answer at "required", so only the SAMPLE
// backend can keep the card off Home (and off the Home drawer beside Work).
describe('a SAMPLE-pinned build', () => {
  it('never reads acceptance, never renders the card and never holds Home for it', async () => {
    const { pinnedSampleSupabaseOrigin } = await import('../../../../src/lib/sampleBackend');
    backend.config.supabaseUrl = pinnedSampleSupabaseOrigin();
    const required: boolean[] = [];
    runtime.state.index = 0;
    runtime.state.effectIndex = 0;
    const tree = LegalAcceptanceCard({ onRequiredChange: (value) => { required.push(value); } });
    await Promise.resolve();
    expect(tree).toBeNull();
    expect(service.load).not.toHaveBeenCalled();
    expect(service.record).not.toHaveBeenCalled();
    expect(required).toEqual([false]);
  });

  it('still shows the card on a live build', () => {
    const tree = render();
    expect(tree).not.toBeNull();
    expect(service.load).toHaveBeenCalled();
  });
});
