import { useEffect, useState } from 'react';
import { Body, Button, Card, Heading } from '../components/ui';
import { ParetoChart } from '../components/ParetoChart';
import { surveyReasonsPareto } from '../lib/surveyReasons';
import { pulseCount, pulseDate, pulseObject, pulseRows, pulseText } from '../lib/pulseCatalog';
import { withReadDeadline } from '../lib/readDeadline';
import { useBusinessWriter } from '../lib/useBusinessWriter';
import { useNativeUi } from '../lib/useNativeUi';
import { businessRpc } from '../services/businessWriters';

type Survey = { id: string; title: string; draft: boolean; floorWaived: boolean; resultsWithheld: boolean; submissions: number | null; defaultScaleIds: ReadonlySet<string> };
type Cursor = { id: string; rank: number; updatedAt: string };
type Page = { rows: Survey[]; next: Cursor | null };
const isScale = (type: unknown) => type === 'scale' || type === 'rating';

function surveyPage(value: unknown): Page {
  const result = pulseObject(value);
  if (!Array.isArray(result.surveys)) throw new Error('Invalid survey list');
  const rows = pulseRows(result.surveys).flatMap((row): Survey[] => {
    const id = pulseText(row.id), title = pulseText(row.title);
    // Bargaining has a distinct reader and organization switch. The ordinary
    // report refuses it, so a page of these rows must still allow paging on.
    if (!Array.isArray(row.questions)) return [];
    const questions = pulseRows(row.questions);
    if (questions.some((question) => pulseText(question.sectionKey).startsWith('bargaining-v1:'))) return [];
    const defaultScaleIds = new Set(questions.flatMap((question) => {
      const questionId = pulseText(question.id);
      return questionId && isScale(question.type) && Array.isArray(question.options) && question.options.length === 0 ? [questionId] : [];
    }));
    return id && title ? [{ id, title, draft: row.status === 'draft',
      floorWaived: row.floorWaived === true,
      resultsWithheld: row.coverage === null,
      submissions: row.coverage === null ? null : pulseCount(pulseObject(row.reviewLane).responseCount),
      defaultScaleIds,
    }] : [];
  });
  if (result.nextCursor == null) return { rows, next: null };
  const cursor = pulseObject(result.nextCursor);
  const id = pulseText(cursor.id), rank = pulseCount(cursor.rank), updatedAt = pulseDate(cursor.updatedAt);
  if (!id || rank === null || !updatedAt) throw new Error('Invalid survey page cursor');
  return { rows, next: { id, rank, updatedAt } };
}

// #13175: a "select all that apply" question's reasons are counted too and
// drawn as a Pareto chart (lib/surveyReasons.ts).
const COUNTED_OPTIONS = new Set(['radio', 'dropdown', 'yes_no', 'scale', 'rating', 'checkbox']);

type ReportBucket = { value: string | number | boolean; count: number | null };

function reportBuckets(distribution: unknown, defaultScale: boolean, reasons = false): ReportBucket[] {
  const options = pulseRows(distribution).flatMap((bucket): ReportBucket[] => {
    const value = bucket.value;
    const count = pulseCount(bucket.count);
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') return [];
    // Older servers may still withhold a reason. Never turn it into zero.
    if (count === null) return reasons && bucket.withheld === true ? [{ value, count: null }] : [];
    return [{ value, count }];
  });
  if (!defaultScale) return options;
  // Default choices accept both 5 and "5"; the server groups by stored JSON.
  const totals = new Map<string | number | boolean, number>();
  for (const { value, count } of options) {
    if (count === null) continue;
    const choice = typeof value === 'string' && /^[1-5]$/.test(value) ? Number(value) : value;
    totals.set(choice, (totals.get(choice) ?? 0) + count);
  }
  return Array.from(totals, ([value, count]) => ({ value, count }));
}

function surveyReport(value: unknown, survey: Survey) {
  const result = pulseObject(value);
  const submissions = pulseCount(result.responseCount);
  // Only a survey marked as waived by the server may report below 25.
  const minimum = pulseCount(result.privacyMinResponses);
  if (result.surveyId !== survey.id || submissions === null || minimum === null || minimum < (survey.floorWaived ? 3 : 25) || typeof result.available !== 'boolean') {
    throw new Error('Invalid survey report');
  }
  const available = result.available && submissions >= minimum;
  const questions = available ? pulseRows(result.questions).flatMap((row) => {
    const id = pulseText(row.id), label = pulseText(row.label), answered = pulseCount(row.answered);
    if (!id || !label) return [];
    const withheld = row.withheld !== false || answered === null;
    const type = pulseText(row.type);
    const options = !withheld && COUNTED_OPTIONS.has(type)
      ? reportBuckets(row.distribution, isScale(type) && survey.defaultScaleIds.has(id), type === 'checkbox') : [];
    return [{ id, label, withheld, answered, options, type }];
  }) : [];
  return { available, minimum, submissions, questions };
}

export function StaffSurveyResults() {
  const { t, locale } = useNativeUi();
  const writer = useBusinessWriter();
  const [page, setPage] = useState<Page | null>(null);
  const [request, setRequest] = useState<{ after: Cursor | null }>({ after: null });
  const [settled, setSettled] = useState<typeof request | null>(null);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const busy = settled !== request;
  useEffect(() => {
    let current = true;
    const read = new AbortController();
    void withReadDeadline(businessRpc(writer, 'get_staff_engagement_surveys', {
      p_status: null, p_after: request.after, p_limit: 20,
    }, read.signal)).then(surveyPage).then((next) => {
      if (!current) return;
      setPage((previous) => {
        if (!request.after || !previous) return next;
        const seen = new Set(previous.rows.map((row) => row.id));
        return { rows: previous.rows.concat(next.rows.filter((row) => !seen.has(row.id))), next: next.next };
      });
      setFailed(false);
    }).catch((error: unknown) => {
      read.abort();
      if (!current) return;
      if (pulseObject(error).code === '42501') { setPage(null); setSelected(null); }
      setFailed(true);
    }).finally(() => { if (current) setSettled(request); });
    return () => { current = false; read.abort(); };
  }, [writer, request]);
  const format = new Intl.NumberFormat(locale);
  return <>
    {!busy && failed ? <Card>
      <Body accessibilityRole="alert">{t('Survey history could not be loaded.')}</Body>
      <Button label={t('Try again')} variant="secondary" onPress={() => setRequest({ after: page?.next ?? null })} />
    </Card> : null}
    {busy && !page ? <Body muted>{t('Loading your surveys')}</Body> : null}
    {page?.rows.length === 0 && !page.next && !failed ? <Body muted>{t('No survey results yet.')}</Body> : null}
    {page?.rows.map((survey) => {
      const canOpen = !survey.draft && !survey.resultsWithheld;
      const open = canOpen && selected === survey.id;
      return <Card key={survey.id}>
        <Heading level={3}>{survey.title}</Heading>
        {survey.floorWaived ? <Body muted>{t('This survey may show results when fewer than 25 people have answered.')}</Body> : null}
        {survey.submissions !== null ? <Body muted>{t(survey.submissions === 1 ? '{count} submission' : '{count} submissions', { count: format.format(survey.submissions) })}</Body>
          : !open ? <Body muted>{t('Submission count unavailable')}</Body> : null}
        {survey.draft ? <Body muted>{t('Results are available after the survey opens.')}</Body> : null}
        {canOpen ? <Button label={t(open ? 'Hide results' : 'View results')} variant="secondary"
          accessibilityLabel={t(open ? 'Hide results for {title}' : 'View results for {title}', { title: survey.title })}
          onPress={() => setSelected(open ? null : survey.id)} /> : null}
        {open ? <SurveyReport survey={survey} /> : null}
      </Card>;
    })}
    {page?.next && (!failed || busy) ? <Button label={t('Load more')} variant="quiet" busy={busy}
      onPress={() => setRequest({ after: page.next })} /> : null}
  </>;
}

function SurveyReport({ survey }: { survey: Survey }) {
  const { t, locale } = useNativeUi();
  const writer = useBusinessWriter();
  const [report, setReport] = useState<ReturnType<typeof surveyReport> | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [done, setDone] = useState<number | null>(null);
  useEffect(() => {
    let current = true;
    const read = new AbortController();
    void withReadDeadline(businessRpc(writer, 'get_organization_survey_report', { p_survey_id: survey.id }, read.signal))
      .then((value) => surveyReport(value, survey)).then((next) => { if (current) { setReport(next); setFailed(false); } })
      .catch(() => { read.abort(); if (current) { setReport(null); setFailed(true); } })
      .finally(() => { if (current) setDone(attempt); });
    return () => { current = false; read.abort(); };
  }, [writer, survey, attempt]);
  if (done !== attempt) return <Body muted>{t('Loading survey results')}</Body>;
  if (failed || !report) return <>
    <Body accessibilityRole="alert">{t('Survey results could not be loaded.')}</Body>
    <Button label={t('Try again')} variant="secondary" onPress={() => setAttempt((value) => value + 1)} />
  </>;
  const format = new Intl.NumberFormat(locale);
  return <>
    {report.submissions !== survey.submissions ? <Body>{t(report.submissions === 1 ? '{count} submission' : '{count} submissions', { count: format.format(report.submissions) })}</Body> : null}
    {!report.available ? <Body muted>{t('Results need at least {count} submissions.', { count: format.format(report.minimum) })}</Body> :
      report.questions.map((question) => <Card key={question.id}>
        <Heading level={3}>{question.label}</Heading>
        {question.withheld ? <Body muted>{t('Withheld for privacy')}</Body> : <>
          <Body muted>{t('{count} answers', { count: format.format(question.answered ?? 0) })}</Body>
          {question.type === 'checkbox' && question.options.length > 1 ? (() => {
            const figures = surveyReasonsPareto(question, report.minimum);
            return figures ? <ParetoChart figures={figures} use="survey" arrivalKey={`survey:${survey.id}:${question.id}`} /> : null;
          })() : question.options.flatMap(({ value, count }) => count === null ? [] : [<Body key={JSON.stringify(value)}>{question.type === 'yes_no' && (value === 'yes' || value === true) ? t('Yes')
            : question.type === 'yes_no' && (value === 'no' || value === false) ? 'No'
            : typeof value === 'number' ? format.format(value) : String(value)} · {format.format(count)}</Body>])}
        </>}
      </Card>)}
  </>;
}
