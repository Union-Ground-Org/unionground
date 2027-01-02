// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, type Rendered } from '../testing/reactNativeStandIn';

// #9495 (#11278): the phone's organization currency is never
// guessed. Outside a session (the seeded demo) it is US dollars; in a session
// it is null until the member configuration read for the selected
// organization answers, null after that read fails, and a read cached for
// another organization is asked again rather than trusted.
const runtime = vi.hoisted(() => ({
  freshSession: false,
  app: { mode: 'authenticated', session: null as null | { access_token: string }, organizationID: 'org-1' as string | null },
  rpc: vi.fn(),
}));
vi.mock('../state/AppProvider', () => ({ useApp: () => runtime.freshSession
  ? { ...runtime.app, session: runtime.app.session && { ...runtime.app.session } } : runtime.app }));
vi.mock('./supabase', () => ({ createCapturedSessionRpcClient: () => ({ rpc: runtime.rpc }) }));

import { refreshMemberConfiguration, useMemberOrganizationCurrency, useMemberOrganizationSwitchRead, useMemberOrganizationSwitchStatus } from './memberSwitches';

const seen: (string | null)[] = [];
function Probe() {
  seen.push(useMemberOrganizationCurrency());
  return null;
}
const last = () => seen.at(-1);
let screen: Rendered | null = null;

afterEach(async () => {
  await screen?.unmount();
  screen = null;
  seen.length = 0;
  runtime.rpc.mockReset();
  runtime.freshSession = false;
  runtime.app = { mode: 'authenticated', session: null, organizationID: 'org-1' };
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

describe('useMemberOrganizationCurrency', () => {
  it('is US dollars outside a signed-in session', async () => {
    runtime.app = { mode: 'signedOut', session: null, organizationID: null };
    screen = await render(h(Probe));
    expect(last()).toBe('USD');
    expect(runtime.rpc).not.toHaveBeenCalled();
  });

  it('is null while the read is pending, then the organization currency', async () => {
    const read = deferred<{ data: unknown; error: unknown }>();
    runtime.rpc.mockReturnValueOnce(read.promise);
    runtime.app = { mode: 'authenticated', session: { access_token: 'token-pending' }, organizationID: 'org-1' };
    screen = await render(h(Probe));
    expect(last()).toBeNull();
    await act(async () => { read.resolve({ data: { organizationId: 'org-1', switches: { 'limits.money.currency': 'JPY' } }, error: null }); });
    expect(last()).toBe('JPY');
  });

  it('stays null when the read fails', async () => {
    runtime.rpc.mockResolvedValueOnce({ data: null, error: { message: 'unavailable' } });
    runtime.app = { mode: 'authenticated', session: { access_token: 'token-failed' }, organizationID: 'org-1' };
    screen = await render(h(Probe));
    await act(async () => {});
    expect(last()).toBeNull();
  });

  it("asks again when the cached read belongs to another organization", async () => {
    runtime.rpc
      .mockResolvedValueOnce({ data: { organizationId: 'org-2', switches: { 'limits.money.currency': 'USD' } }, error: null })
      .mockResolvedValueOnce({ data: { organizationId: 'org-1', switches: { 'limits.money.currency': 'CAD' } }, error: null });
    runtime.app = { mode: 'authenticated', session: { access_token: 'token-switched' }, organizationID: 'org-1' };
    screen = await render(h(Probe));
    await act(async () => {});
    expect(runtime.rpc).toHaveBeenCalledTimes(2);
    expect(last()).toBe('CAD');
    expect(seen).not.toContain('USD');
  });

  // #11278: a same-organization currency change leaves the
  // cached read stale; a screen that learns so refreshes it.
  it('reads again after refreshMemberConfiguration', async () => {
    runtime.rpc
      .mockResolvedValueOnce({ data: { organizationId: 'org-1', switches: { 'limits.money.currency': 'USD' } }, error: null })
      .mockResolvedValueOnce({ data: { organizationId: 'org-1', switches: { 'limits.money.currency': 'JPY' } }, error: null });
    runtime.app = { mode: 'authenticated', session: { access_token: 'token-refresh' }, organizationID: 'org-1' };
    screen = await render(h(Probe));
    await act(async () => {});
    expect(last()).toBe('USD');
    await act(async () => { refreshMemberConfiguration(); });
    await act(async () => {});
    expect(runtime.rpc).toHaveBeenCalledTimes(2);
    expect(last()).toBe('JPY');
  });
});

// #11327: the dues switch is read for the
// selected organization only, never from another organization's cached read.
const switches: (boolean | null)[] = [];
function SwitchProbe() {
  switches.push(useMemberOrganizationSwitchRead('features.dues.enabled', true));
  return null;
}

describe('useMemberOrganizationSwitchRead', () => {
  afterEach(() => { switches.length = 0; });

  it('is the absent default outside a signed-in session', async () => {
    runtime.app = { mode: 'signedOut', session: null, organizationID: null };
    screen = await render(h(SwitchProbe));
    expect(switches.at(-1)).toBe(true);
  });

  it("never takes another organization's switched-off read for this one", async () => {
    runtime.rpc
      .mockResolvedValueOnce({ data: { organizationId: 'org-2', switches: { 'features.dues.enabled': false } }, error: null })
      .mockResolvedValueOnce({ data: { organizationId: 'org-1', switches: { 'features.dues.enabled': true } }, error: null });
    runtime.app = { mode: 'authenticated', session: { access_token: 'token-switch-orgs' }, organizationID: 'org-1' };
    screen = await render(h(SwitchProbe));
    await act(async () => {});
    expect(runtime.rpc).toHaveBeenCalledTimes(2);
    expect(switches.at(-1)).toBe(true);
    expect(switches).not.toContain(false);
  });

  it('follows a configuration refresh for the same organization', async () => {
    runtime.rpc
      .mockResolvedValueOnce({ data: { organizationId: 'org-1', switches: { 'features.dues.enabled': true } }, error: null })
      .mockResolvedValueOnce({ data: { organizationId: 'org-1', switches: { 'features.dues.enabled': false } }, error: null });
    runtime.app = { mode: 'authenticated', session: { access_token: 'token-switch-refresh' }, organizationID: 'org-1' };
    screen = await render(h(SwitchProbe));
    await act(async () => {});
    expect(switches.at(-1)).toBe(true);
    await act(async () => { refreshMemberConfiguration(); });
    await act(async () => {});
    expect(switches.at(-1)).toBe(false);
  });
});

describe('organization switch failure status for a directly opened screen', () => {
  let status: ReturnType<typeof useMemberOrganizationSwitchStatus>;
  function StatusProbe() { status = useMemberOrganizationSwitchStatus('features.civic.watchlist', false); return null; }

  it('distinguishes pending, failure and confirmed off, with an explicit retry', async () => {
    const read = deferred<{ data: unknown; error: unknown }>();
    runtime.rpc.mockReturnValueOnce(read.promise).mockResolvedValue({ data: { organizationId: 'org-1', switches: {} }, error: null });
    runtime.app.session = { access_token: 'watch-failure-retry' };
    screen = await render(h(StatusProbe));
    expect(status!).toEqual({ enabled: null, failed: false });
    await act(async () => { read.resolve({ data: null, error: { message: 'offline' } }); });
    expect(status!).toEqual({ enabled: null, failed: true });
    await act(async () => { refreshMemberConfiguration(); });
    expect(status!).toEqual({ enabled: false, failed: false });
  });

  it('keeps the new organization pending and never exposes the previous enabled result', async () => {
    const old = deferred<{ data: unknown; error: unknown }>();
    runtime.rpc.mockReturnValueOnce(old.promise).mockResolvedValue({ data: { organizationId: 'org-2', switches: {} }, error: null });
    runtime.app.session = { access_token: 'watch-late-previous-org' };
    screen = await render(h(StatusProbe));
    runtime.app = { ...runtime.app, organizationID: 'org-2' };
    await screen.rerender(h(StatusProbe));
    await act(async () => {});
    expect(status!).toEqual({ enabled: null, failed: false });
    await act(async () => { old.resolve({ data: { organizationId: 'org-1', switches: { 'features.civic.watchlist': true } }, error: null }); });
    expect(status!).toEqual({ enabled: false, failed: false });
  });

  it('reports failure when both configuration reads belong to another organization', async () => {
    runtime.rpc.mockResolvedValue({ data: { organizationId: 'org-2', switches: { 'features.civic.watchlist': true } }, error: null });
    runtime.app.session = { access_token: 'watch-wrong-org-twice' };
    screen = await render(h(StatusProbe));
    await act(async () => {});
    expect(runtime.rpc).toHaveBeenCalledTimes(2);
    expect(status!).toEqual({ enabled: null, failed: true });
  });

  it('does not keep committing the same failure when the session wrapper is recreated', async () => {
    runtime.freshSession = true;
    runtime.app.session = { access_token: 'watch-failure-fresh-wrapper' };
    runtime.rpc.mockRejectedValue(new Error('configuration unavailable'));
    screen = await render(h(StatusProbe));
    await act(async () => {});
    expect(status!).toEqual({ enabled: null, failed: true });
    expect(runtime.rpc.mock.calls.length).toBeLessThanOrEqual(2);
  });
});
