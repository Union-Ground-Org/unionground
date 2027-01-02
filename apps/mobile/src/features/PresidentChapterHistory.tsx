import { useIsFocused } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Body, Button, ButtonRow, Card, Heading, Screen } from '../components/ui';
import { deviceCalendarDay } from '../lib/evidenceTimestamp';
import { replyReadsAsNoAnswer } from '../lib/fetchNoAnswer';
import { nativeChapterText, type NativeUiKey } from '../lib/nativeUiCopy';
import { withReadDeadline } from '../lib/readDeadline';
import { isReadRefusal } from '../lib/readRefusal';
import { useBusinessWriter } from '../lib/useBusinessWriter';
import { useNativeUi } from '../lib/useNativeUi';
import { businessRpc } from '../services/businessWriters';
import { useApp } from '../state/AppProvider';

const categories = [
  ['milestone', 'Key dates', 'Milestones published in the campaign record.'],
  ['leadership_term', 'Officers over time', 'Leadership terms recorded in the organization timeline. A missing end date does not confirm who holds office today.'],
  ['contract', 'Contracts', 'Contracts in the campaign library, by publication date.'],
  ['decision', 'Major outcomes', 'Decisions published in the campaign record.'],
] as const;
const pageSize = 6;
type Category = typeof categories[number];
type Entry = { id: string; title: string; detail: string | null; effective_on: string | null; ended_on: string | null; source_label: string | null };
type Page = { category: Category; offset: number };
const accessError = 'We could not confirm your campaign chair access to this campaign. Check your role and campaign, then try again.';

export function PresidentChapterHistory({ chapterLabel }: { chapterLabel?: string }) {
  const focused = useIsFocused();
  const app = useApp();
  const { language, t } = useNativeUi();
  const chapterText = (text: string) => language === 'en' ? nativeChapterText(text, chapterLabel, language) : text;
  const { organizationID, session, chapterMemberships } = app;
  const chapterID = chapterMemberships.find(entry => entry.selected && entry.organizationID === organizationID)?.chapterID;
  if (!focused || app.privacyCovered || app.locked) return null;
  return <Screen>
    <Heading>{chapterText(t('Campaign history'))}</Heading>
    {app.mode === 'authenticated' && session && !app.sessionRestricted && !app.sessionRestrictionPending
      && !app.assuranceUnavailable && chapterID && organizationID
      ? <History key={JSON.stringify([session.user.id, organizationID, chapterID])} organizationID={organizationID} chapterID={chapterID} chapterText={chapterText} />
      : <Card><Body accessibilityRole="alert">{chapterText(t(accessError))}</Body>
        <Button label={t('Try again')} onPress={() => { void app.refresh(); }} /></Card>}
  </Screen>;
}

function History({ organizationID, chapterID, chapterText }: {
  organizationID: string; chapterID: string; chapterText: (text: string) => string;
}) {
  const { t, locale, regionalFormats } = useNativeUi();
  const writer = useBusinessWriter();
  const [page, setPage] = useState<Page>({ category: categories[0], offset: 0 });
  const [result, setResult] = useState<{ page: Page; rows?: Entry[]; failure?: NativeUiKey } | null>(null);
  const { category, offset } = page;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const read = async () => {
      const rows = await businessRpc(writer, 'list_vp_chapter_history', {
        p_expected_organization: organizationID, p_expected_chapter: chapterID, p_kind: category[0], p_offset: offset,
      }, signal);
      if (!Array.isArray(rows) || rows.some(row => !row?.id || typeof row.title !== 'string')) throw new Error('Invalid history page');
      return rows as Entry[];
    };
    void withReadDeadline(read()).then(rows => {
      if (!signal.aborted) setResult({ page, rows });
    }, (error: unknown) => {
      if (signal.aborted) return;
      controller.abort();
      const problem = error as { status?: unknown; code?: unknown; message?: unknown } | null;
      const failure = isReadRefusal(error) ? accessError
        : replyReadsAsNoAnswer(problem?.status, problem?.code, problem?.message) ? 'You’re offline. Reconnect to load campaign history.'
        : 'Campaign history did not load. Check your connection and try again.';
      setResult({ page, failure });
    });
    return () => controller.abort();
  }, [writer, organizationID, chapterID, category, offset, page]);
  const current = result?.page === page ? result : null;
  const rows = current?.rows;
  const day = (value: string | null) => deviceCalendarDay(value, locale, { dateOnly: true, regionalFormats }) ?? t('Date not recorded');
  return <>
    <ButtonRow accessibilityRole="radiogroup" accessibilityLabel={chapterText(t('Campaign history'))}>
      {categories.map(item => <Button key={item[0]} accessibilityRole="radio" variant={item === category ? 'primary' : 'secondary'}
        selected={item === category} label={t(item[1])} onPress={() => setPage({ category: item, offset: 0 })} />)}
    </ButtonRow>
    <Body muted>{chapterText(t(category[2]))}</Body>
    <View accessibilityLiveRegion="polite">
      {!current ? <Body>{chapterText(t('Loading campaign history…'))}</Body>
        : !rows?.length ? <Body accessibilityRole={current.failure ? 'alert' : undefined}>
          {chapterText(t(current.failure ?? 'No published entries are visible in this category for the selected campaign.'))}
        </Body> : null}
    </View>
    {rows?.slice(0, pageSize).map(row => <Card key={row.id}>
      <Body muted>{day(row.effective_on)}{row.ended_on ? ' – ' + day(row.ended_on) : ''}</Body>
      <Heading level={2}>{row.title}</Heading>
      {row.detail ? <Body>{row.detail}</Body> : null}
      {row.source_label ? <Body muted>{t('Source: {source}', { source: row.source_label })}</Body> : null}
    </Card>)}
    {current && !rows?.length ? <Button label={t('Try again')} onPress={() => setPage({ ...page })} /> : null}
    {offset > 0 ? <Button variant="secondary" label={t('Newer entries')} onPress={() => setPage({ category, offset: offset - pageSize })} /> : null}
    {rows && rows.length > pageSize ? <Button variant="secondary" label={t('Older entries')} onPress={() => setPage({ category, offset: offset + pageSize })} /> : null}
  </>;
}
