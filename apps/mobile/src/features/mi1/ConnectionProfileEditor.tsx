import { useState } from 'react';
import { View } from 'react-native';
import { LengthCounter } from '../../components/LengthCounter';
import { Body, Button, Heading } from '../../components/ui';
import { CONNECTION_ISSUE_TOPICS, CONNECTION_SECTORS, connectionDraft, validConnectionDraft,
  type ConnectionDraft, type ConnectionWorkspace } from '../../lib/connectionSuggestionsShared';
import { ConnectionChoices, ConnectionField, ConnectionToggle, connectionStyles, type ConnectionTranslator } from './ConnectionControls';
import { useNativeUi } from '../../lib/useNativeUi';

const METRO_MAX = 80;

export function ConnectionProfileEditor({ workspace, busy, onPublish, onWithdraw, tr }: {
  workspace: ConnectionWorkspace; busy: boolean; onPublish: (draft: ConnectionDraft) => void; onWithdraw: () => void; tr: ConnectionTranslator;
}) {
  const { t } = useNativeUi();
  const metroHint = t('Up to {count} characters. Pasted text beyond the limit is cut.', { count: METRO_MAX });
  const [draft, setDraft] = useState(() => connectionDraft(workspace.draft));
  const [consent, setConsent] = useState(false);
  const change = <K extends keyof ConnectionDraft>(key: K, value: ConnectionDraft[K]) => {
    setDraft((prior) => ({ ...prior, [key]: value })); setConsent(false);
  };
  const toggle = (field: 'sectorKeys' | 'declaredIssueKeys' | 'expertiseOffered', key: string, selected: boolean) => {
    change(field, selected ? [...draft[field], key] : draft[field].filter((item) => item !== key));
  };
  return <View style={connectionStyles.section}>
    <Heading level={3}>{tr('profile')}</Heading><Body>{tr('publicNotice')}</Body>
    <ConnectionChoices label={tr('unitKind')} value={draft.kind} disabled={busy}
      options={[{ key: 'chapter', label: tr('chapter') }, { key: 'local', label: tr('localUnit') }]}
      onChange={(kind) => change('kind', kind === 'local' ? 'local' : 'chapter')} />
    {(['country', 'state'] as const).map((key) => <ConnectionField key={key} label={tr(`${key}Label`)} value={draft.location[key]}
      disabled={busy} maxLength={8} hint={tr('locationFormat')} autoCapitalize="characters"
      onChange={(value) => change('location', { ...draft.location, [key]: value.trim().toUpperCase() })} />)}
    <ConnectionField label={tr('metroLabel')} value={draft.location.metro} disabled={busy} maxLength={METRO_MAX}
      hint={`${tr('locationFormat')} ${metroHint}`} autoCapitalize="sentences"
      onChange={(metro) => change('location', { ...draft.location, metro })} />
    <Body muted>{metroHint}</Body>
    <LengthCounter value={draft.location.metro} max={METRO_MAX} />
    <Body muted>{tr('locationFormat')}</Body>
    {([
      ['sectorKeys', 'sectorsLabel', CONNECTION_SECTORS],
      ['declaredIssueKeys', 'prioritiesLabel', CONNECTION_ISSUE_TOPICS],
      ['expertiseOffered', 'expertiseLabel', CONNECTION_ISSUE_TOPICS],
    ] as const).map(([field, title, values]) => <View key={field} style={connectionStyles.group}>
      <Heading level={3}>{tr(title)}</Heading>
      {field === 'sectorKeys' && <Body muted>{tr('sectorLimit')}</Body>}
      {field === 'declaredIssueKeys' && <Body muted>{tr('declared')}</Body>}
      {values.map((key) => <ConnectionToggle key={key} label={tr(key)} checked={draft[field].includes(key)}
        disabled={busy || (field === 'sectorKeys' && draft.sectorKeys.length >= 5 && !draft.sectorKeys.includes(key))}
        onChange={(selected) => toggle(field, key, selected)} />)}
    </View>)}
    <ConnectionToggle label={tr('shareAnalyzed')} checked={draft.shareAnalyzedIssues} disabled={busy} onChange={(value) => change('shareAnalyzedIssues', value)} />
    <ConnectionToggle label={tr('consent')} checked={consent} disabled={busy} onChange={setConsent} />
    <Button label={tr('save')} busy={busy} disabled={!consent || !validConnectionDraft(draft)} disabledReason={!consent ? t('Confirm consent to share this profile.') : draft.sectorKeys.length > 5 ? tr('sectorLimit') : draft.location.metro && draft.location.metro.trim().length < 2 ? t('Use at least two characters for the city.') : tr('locationFormat')}
      onPress={() => { if (consent && !busy && validConnectionDraft(draft)) onPublish(draft); }} />
    {workspace.profile && <Button label={tr('withdraw')} variant="secondary" disabled={busy} disabledReason={t('Wait for the current action to finish.')} onPress={onWithdraw} />}
  </View>;
}
