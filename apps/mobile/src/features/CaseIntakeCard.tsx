import { View } from 'react-native';
import { Body, Button, Card, Heading } from '../components/ui';
import { mobileScreenFormatter } from '../lib/organizationRegionalFormats';
import { useNativeUi } from '../lib/useNativeUi';
import { isCivilDate } from '../services/memberCaseActions';
import type { MemberCaseDetail } from '../models/member';
import { spacing } from '../theme/tokens';
import { useKeptOnCasePage } from './casePageKept';

// A member may write 10,000 characters. Past this many, the page shows the
// start and a button, so the rest of the case stays within reach.
export const CASE_INTAKE_PREVIEW = 600;

/** The start of a long text, cut between words, or null when all of it shows. */
export function caseIntakePreview(value: string): string | null {
  // A little over the limit is shown whole: a button that uncovers one line helps nobody.
  if (value.length <= CASE_INTAKE_PREVIEW + 200) return null;
  const start = value.slice(0, CASE_INTAKE_PREVIEW);
  const space = start.search(/\s\S*$/u);
  return `${(space > CASE_INTAKE_PREVIEW / 2 ? start.slice(0, space) : Array.from(start).slice(0, -1).join('')).trimEnd()}…`;
}

/**
 * #15864: what was written when the case was opened, in the order and words of
 * the website's Case details. Everyone who may open the case reads it: the
 * member on their own case, and the Steward or Grievance coordinator who gets
 * it. A field left empty says so, and a case with none of the four says that
 * nothing was recorded. The member also reads the contract articles they
 * named; staff have them beside the current step.
 */
export function CaseIntakeCard({ intake, articles }: {
  intake: NonNullable<MemberCaseDetail['intake']>;
  /** Left out where the page names the contract clause elsewhere. */
  articles?: string | null;
}) {
  const { locale, regionalFormats, t } = useNativeUi();
  const description = intake.description?.trim() ?? '';
  const remedy = intake.remedySought?.trim() ?? '';
  const date = isCivilDate(intake.incidentDate ?? '')
    ? mobileScreenFormatter(locale, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }, regionalFormats).format(new Date(`${intake.incidentDate}T12:00:00Z`))
    : '';
  const filing = intake.filingStatus === 'informal' ? t('Informal: not filed with the employer')
    : intake.filingStatus === 'filed' ? t('Filed with the employer') : '';
  const recorded = Boolean(description || remedy || date || filing);
  return (
    <Card testID="case-intake">
      <Heading level={2}>{t('Issue details')}</Heading>
      {recorded ? (
        <>
          <IntakeText label={t('What happened')} value={description} />
          <IntakeText label={t('Date it happened')} value={date} ours />
          <IntakeText label={t('Remedy sought')} value={remedy} />
          <IntakeText label={t('Informal or filed')} value={filing} ours />
        </>
      ) : <Body muted>{t('What happened, the date and the remedy were not recorded when this issue was opened.')}</Body>}
      {articles === undefined ? null : <IntakeText label={t('Contract clause')} value={articles?.trim() ?? ''} />}
    </Card>
  );
}

// Words a person typed keep the reader's text size: fitWords sizes a whole text
// by its longest word, so one pasted link would take the large text away.
function IntakeText({ label, value, ours = false }: { label: string; value: string; ours?: boolean }) {
  const { t } = useNativeUi();
  const [open, setOpen] = useKeptOnCasePage('', `intake ${label}`, false);
  const preview = caseIntakePreview(value);
  return (
    <View style={{ gap: spacing.xs }}>
      <Body muted>{label}</Body>
      <Body fitWords={ours || !value}>{value ? (open ? value : preview ?? value) : t('Not recorded')}</Body>
      {preview === null ? null : (
        <Button
          label={t(open ? 'Show less' : 'Show the full text')}
          accessibilityLabel={`${t(open ? 'Show less' : 'Show the full text')}: ${label}`}
          fitWords variant="secondary" expanded={open} onPress={() => setOpen(!open)}
        />
      )}
    </View>
  );
}
