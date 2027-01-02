// Member-visible organization switches for native screens
// (restore-everything campaign). One get_member_organization_configuration()
// read per access token and organization, shared by screens; the server enforces
// each switch, and this only keeps the UI honest. While the read is pending or
// fails, the caller's registered default applies.
import type { Session } from '@supabase/supabase-js';
import { useEffect, useState, useSyncExternalStore } from 'react';

import { isFeatureEnabled, type OrganizationSwitchConfiguration } from '../lib/featureSwitches';
import { DEFAULT_CURRENCY, organizationCurrency } from '../../../../src/lib/money.js';
import { useApp } from '../state/AppProvider';
import { createCapturedSessionRpcClient } from './supabase';

type MemberConfiguration = (NonNullable<OrganizationSwitchConfiguration> & {
  organizationId?: string | null;
  labelOverrides?: Record<string, unknown> | null;
}) | null;

const cache = new Map<string, Promise<MemberConfiguration>>();

function requestMemberConfiguration(session: Session): Promise<MemberConfiguration> {
  const token = session.access_token;
  const response: PromiseLike<{ data: unknown; error: unknown }> = createCapturedSessionRpcClient(session).rpc('get_member_organization_configuration');
  const request = Promise.resolve(response)
    .then(({ data, error }): MemberConfiguration => {
      if (error) throw new Error('configuration unavailable');
      return data as MemberConfiguration;
    });
  cache.clear();
  cache.set(token, request);
  request.catch(() => { if (cache.get(token) === request) cache.delete(token); });
  return request;
}

// #9495 (#11278): a screen that learns the configuration is stale
// (the server named another currency) drops the shared read; hooks that read
// through useConfigurationGeneration ask again.
let generation = 0;
const generationListeners = new Set<() => void>();
export function refreshMemberConfiguration(): void {
  cache.clear();
  generation += 1;
  generationListeners.forEach((listener) => listener());
}
function useConfigurationGeneration(): number {
  return useSyncExternalStore(
    (listener) => { generationListeners.add(listener); return () => { generationListeners.delete(listener); }; },
    () => generation,
    () => generation,
  );
}

export function loadMemberConfiguration(session: Session): Promise<MemberConfiguration> {
  return cache.get(session.access_token) ?? requestMemberConfiguration(session);
}

type NavigationLabels = {
  chapterTerm?: string;
  chaptersTerm?: string;
  worksiteTerm?: string;
  worksitesTerm?: string;
  casesLabel?: string;
  rightsLabel?: string;
};
type NavigationLabelOptions = { chapter?: boolean; cases?: boolean; rights?: boolean };

// Menu labels use the database's 40-character, no-angle-bracket or
// control-character rule. Callers request them only in English, as on the web.
function menuLabel(raw: unknown): string | undefined {
  const label = typeof raw === 'string' ? raw.trim() : '';
  return label && [...label].length <= 40 && !/[<>\p{Cc}]/u.test(label) ? label : undefined;
}

function organizationTerm(raw: unknown): string | undefined {
  const term = typeof raw === 'string' ? raw.trim() : '';
  return /^\p{L}[\p{L} '&-]{0,29}$/u.test(term) ? term : undefined;
}

export function useMemberNavigationLabels(options: NavigationLabelOptions): NavigationLabels {
  const { mode, session, organizationID, sessionRestricted } = useApp();
  const token = (options.chapter || options.cases || options.rights) && mode === 'authenticated' && !sessionRestricted ? session?.access_token : undefined;
  const [read, setRead] = useState<{ token: string; organizationID: string; labels: NonNullable<MemberConfiguration>['labelOverrides'] } | null>(null);
  useEffect(() => {
    if (!token || !session || !organizationID) return undefined;
    let active = true;
    void (async () => {
      // The root navigation recorder already asks for this configuration. A
      // chapter switch can change organizations without refreshing the token,
      // so re-read only when the shared response belongs to a different scope.
      const request = loadMemberConfiguration(session);
      let configuration = await request;
      if (!active) return;
      if (configuration?.organizationId !== organizationID) {
        configuration = await (cache.get(token) === request ? requestMemberConfiguration(session) : loadMemberConfiguration(session));
      }
      if (!active || configuration?.organizationId !== organizationID) return;
      setRead({ token, organizationID, labels: configuration.labelOverrides });
    })().catch(() => { if (active) setRead(null); });
    return () => { active = false; };
  }, [token, session, organizationID]);
  if (!read || read.token !== token || read.organizationID !== organizationID) return {};
  return {
    chapterTerm: options.chapter ? organizationTerm(read.labels?.['term.chapter']) : undefined,
    chaptersTerm: options.chapter ? organizationTerm(read.labels?.['term.chapters']) : undefined,
    worksiteTerm: options.chapter ? organizationTerm(read.labels?.['term.worksite']) : undefined,
    worksitesTerm: options.chapter ? organizationTerm(read.labels?.['term.worksites']) : undefined,
    casesLabel: options.cases ? menuLabel(read.labels?.['nav.myCases']) : undefined,
    rightsLabel: options.rights ? menuLabel(read.labels?.['nav.knowRights']) : undefined,
  };
}

export function useMemberChapterLabel(activeOnRoute: boolean): string | undefined {
  return useMemberNavigationLabels({ chapter: activeOnRoute }).chapterTerm;
}

export function useMemberSwitch(key: string, fallback: boolean): boolean {
  const { mode, session } = useApp();
  const [enabled, setEnabled] = useState(fallback);
  useEffect(() => {
    if (mode !== 'authenticated' || !session?.access_token) { setEnabled(fallback); return undefined; }
    let active = true;
    void loadMemberConfiguration(session)
      .then((configuration) => { if (active) setEnabled(isFeatureEnabled(configuration, key, fallback)); })
      .catch(() => { if (active) setEnabled(fallback); });
    return () => { active = false; };
  }, [mode, session, key, fallback]);
  return enabled;
}

// The switch as the member's own read gives it (`absent` stands for a key the
// map does not carry), or null while that read is pending, after it fails, and
// outside a signed-in session. For copy that must not name a feature before a
// read says it is on: the switch map reports a switch held for its release day
// as off (docs/contracts/staged-feature-releases.md;
// BUG-UG-HELD-FEATURE-TRACES-PACKET-LIMIT-AND-MAP-SUBTITLE-20261113).
export function useMemberSwitchRead(key: string, absent: boolean): boolean | null {
  const { mode, session } = useApp();
  const token = mode === 'authenticated' ? session?.access_token ?? null : null;
  const [read, setRead] = useState<{ token: string; key: string; value: boolean } | null>(null);
  useEffect(() => {
    if (!token || !session) return undefined;
    let active = true;
    void loadMemberConfiguration(session)
      .then((configuration) => {
        if (!active) return;
        const value = isFeatureEnabled(configuration, key, absent);
        setRead((current) => (current?.token === token && current.key === key && current.value === value ? current : { token, key, value }));
      })
      .catch(() => { if (active) setRead(null); });
    return () => { active = false; };
  }, [token, session, key, absent]);
  // A read for another session or key is not this one's.
  return read?.token === token && read.key === key ? read.value : null;
}

// #9495: the organization's currency (its limits.money.currency setting) for
// screens that show or take the organization's own money, from the shared
// member configuration read. Outside a signed-in session (the seeded demo) it
// is US dollars, the setting's default. In a session it is null while the read
// is pending, after it fails, or while the read belongs to another
// organization (a chapter switch can change organizations without a new
// token): a screen shows no amount and takes none until the currency is known.
export function useMemberOrganizationCurrency(): string | null {
  const { value } = useOrganizationConfigurationValue(null, true);
  return typeof value === 'string' ? value : null;
}

// #11327: a switch of the signed-in organization itself (features.dues.enabled),
// read the same organization-scoped way as the currency: a cached read of
// another organization is never taken for this one, and a configuration
// refresh reads it again. Outside a signed-in session it is `absent`; in a
// session it is null until this organization's read arrives.
export function useMemberOrganizationSwitchRead(key: string, absent: boolean): boolean | null {
  return useMemberOrganizationSwitchStatus(key, absent).enabled;
}

// A directly opened feature needs to distinguish a failed configuration read
// from one still pending. Existing callers retain their boolean/null API.
export function useMemberOrganizationSwitchStatus(key: string, absent: boolean): { enabled: boolean | null; failed: boolean } {
  const { value, failed } = useOrganizationConfigurationValue(key, absent);
  return { enabled: typeof value === 'boolean' ? value : null, failed };
}

// One organization-scoped read of the member configuration: the currency when
// `switchKey` is null, otherwise that switch.
function useOrganizationConfigurationValue(switchKey: string | null, absent: boolean): { value: string | boolean | null; failed: boolean } {
  const { mode, session, organizationID } = useApp();
  const token = mode === 'authenticated' ? session?.access_token ?? null : null;
  const configurationGeneration = useConfigurationGeneration();
  const [read, setRead] = useState<{ token: string; organizationID: string; generation: number; switchKey: string | null; value: string | boolean | null; failed: boolean } | null>(null);
  useEffect(() => {
    if (!token || !session || !organizationID) return undefined;
    let active = true;
    const publish = (value: string | boolean | null, failed: boolean) => setRead((current) =>
      current?.token === token && current.organizationID === organizationID
        && current.generation === configurationGeneration && current.switchKey === switchKey
        && current.value === value && current.failed === failed
        ? current : { token, organizationID, generation: configurationGeneration, switchKey, value, failed });
    void (async () => {
      const request = loadMemberConfiguration(session);
      let configuration = await request;
      if (!active) return;
      if (configuration?.organizationId !== organizationID) {
        configuration = await (cache.get(token) === request ? requestMemberConfiguration(session) : loadMemberConfiguration(session));
      }
      if (!active) return;
      if (configuration?.organizationId !== organizationID) {
        publish(null, true);
        return;
      }
      const value = switchKey === null ? organizationCurrency(configuration) : isFeatureEnabled(configuration, switchKey, absent);
      publish(value, false);
    })().catch(() => { if (active) publish(null, true); });
    return () => { active = false; };
  }, [token, session, organizationID, configurationGeneration, switchKey, absent]);
  if (mode !== 'authenticated') return { value: switchKey === null ? DEFAULT_CURRENCY : absent, failed: false };
  return read && read.token === token && read.organizationID === organizationID && read.generation === configurationGeneration && read.switchKey === switchKey ? read : { value: null, failed: false };
}
