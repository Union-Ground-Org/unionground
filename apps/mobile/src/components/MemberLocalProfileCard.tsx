import { useIsFocused } from 'expo-router';
import { useEffect, useState } from 'react';
import { deviceCalendarDay } from '../lib/evidenceTimestamp';
import { useNativeUi } from '../lib/useNativeUi';
import { getSupabaseClient } from '../services/supabase';
import { useApp } from '../state/AppProvider';
import { Body, Button, Card, Heading, Notice } from './ui';

type LocalProfile = {
  organizationId?: unknown;
  officeAddress?: unknown;
  officePhone?: unknown;
  officeHours?: unknown;
  contractStartsOn?: unknown;
  contractEndsOn?: unknown;
};
type ProfileResponse = { profile: LocalProfile | null; failed: boolean };

export function MemberLocalProfileCard() {
  const { mode, organizationID, session, sessionRestricted } = useApp();
  const focused = useIsFocused();
  return focused && mode === 'authenticated' && !sessionRestricted && organizationID && session?.user.id
    ? <LocalProfileRead key={JSON.stringify([session.user.id, organizationID])} organizationId={organizationID} />
    : null;
}

function LocalProfileRead({ organizationId }: { organizationId: string }) {
  const { t, locale } = useNativeUi();
  const [response, setResponse] = useState<ProfileResponse | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let current = true;
    const timer = setTimeout(() => controller.abort(), 10000);
    async function read() {
      try {
        const client = getSupabaseClient();
        if (!client) throw new Error('Worker service unavailable');
        const { data, error }: { data: unknown; error: { code: string } | null } =
          await client.rpc('get_member_organization_local_profile', {}).abortSignal(controller.signal);
        if (!current) return;
        if (error) {
          setResponse({ profile: null, failed: !['42501', 'PGRST202'].includes(error.code) });
          return;
        }
        const profile = data && typeof data === 'object' ? data as LocalProfile : null;
        setResponse({ profile: profile?.organizationId === organizationId ? profile : null, failed: false });
      } catch {
        if (current) setResponse({ profile: null, failed: true });
      } finally {
        clearTimeout(timer);
      }
    }
    void read();
    return () => { current = false; clearTimeout(timer); controller.abort(); };
  }, [organizationId, attempt]);

  if (!response) return null;
  if (response.failed) return <Card>
    <Heading level={2} fitWords>{t('Union office and contract')}</Heading>
    <Notice>{t('We couldn’t load your campaign’s office and contract details.')}</Notice>
    <Button label={t('Try again')} variant="secondary" onPress={() => { setResponse(null); setAttempt(value => value + 1); }} />
  </Card>;
  const { profile } = response;
  if (!profile) return null;
  const rows = [
    [t('Office address'), profile.officeAddress],
    [t('Office phone'), profile.officePhone],
    [t('Office hours'), profile.officeHours],
    [t('Contract starts'), typeof profile.contractStartsOn === 'string' ? deviceCalendarDay(profile.contractStartsOn, locale, { dateOnly: true }) : null],
    [t('Contract expires'), typeof profile.contractEndsOn === 'string' ? deviceCalendarDay(profile.contractEndsOn, locale, { dateOnly: true }) : null],
  ].filter((entry): entry is [string, string] => typeof entry[1] === 'string' && Boolean(entry[1].trim()));
  if (!rows.length) return null;
  return (
    <Card>
      <Heading level={2} fitWords>{t('Union office and contract')}</Heading>
      {rows.map(([label, value]) => (
        <Body key={label} fitWords>{label}{'\n'}{value}</Body>
      ))}
    </Card>
  );
}
