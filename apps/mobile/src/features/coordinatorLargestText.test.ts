// BUG-UNIONGROUND-PHONE-GRIEVANCE-COORDINATOR-SCREENS-LARGEST-TEXT-CASELOAD-LINKS-AND-DESK-WORDS-20261219
// (#14829, area 1): at the largest accessibility text size the escalation
// funnel drew no step names, the Home chapter name was cut to "Alder F…", and
// words split mid-word on the Home chapter card ("Tamarac / k County"), the
// desk card kicker ("COORDINADO / R/A DE QUEJAS") and the notice audience line
// ("Destinatari / os"). Each now uses the whole-word fit (useWordFit, as Body
// and Heading's fitWords do), and the funnel gives the step name its own line.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('Campaign lead screens at the largest text (#14829 area 1)', () => {
  it('lets the Home campaign name wrap whole words instead of cutting it to one line', () => {
    const home = read('../../app/(tabs)/home.tsx');
    expect(home).not.toMatch(/chapterIdentityTitle[^\n]*numberOfLines=\{1\}/u);
    expect(home).toContain('<ChapterIdentityTitle color={theme.foreground}>{chapterIdentity.title}</ChapterIdentityTitle>');
    expect(home).toContain("const fit = useWordFit(true, children, styles.chapterIdentityTitle, 'heading');");
    expect(home).toContain('<Body muted fitWords>{chapterIdentity.subtitle}</Body>');
  });

  it('fits the desk card kicker, title and line to whole words', () => {
    const card = read('./home/StaffDeskHomeCard.tsx');
    expect(card).toContain('<FitLine text={eyebrow} metrics={styles.eyebrow} face="caps" color={theme.primary} />');
    expect(card).toContain('<FitLine text={title} metrics={styles.title} face="heading" color={theme.cardForeground} />');
    expect(card).toContain('<FitLine text={line} metrics={styles.line} face="body" color={theme.mutedForeground} />');
    expect(card).toContain('const fit = useWordFit(true, text, metrics, face);');
  });

  it('fits the notice audience line to whole words, in both places it shows', () => {
    const composer = read('./NoticeComposer.tsx');
    expect(composer.match(/<Body fitWords[^>]*>\{t\('Audience: \{name\}'/gu)).toHaveLength(2);
  });

  it('gives each funnel step its name on its own line from large text, beside its count', () => {
    const screens = read('./LiveFeatureScreens.tsx');
    expect(screens).toContain('const stacked = useWindowDimensions().fontScale >= 1.3;');
    expect(screens).toContain('<Body fitWords style={funnelStyles.stackName}>{label}</Body>');
    expect(screens).toContain('<View style={funnelStyles.end}>{figure}</View>');
    expect(screens).toContain('<Body fitWords style={funnelStyles.name}>{label}</Body>');
  });

  // TEST-UNIONGROUND-PHONE-COORDINATOR-SCREENS-DEVICE-READ-AFTER-14903-20261219
  // (#14909): the iPhone read at the largest text still split words on the
  // case queue, Active cases and Chapter notices: "GR-2026-828 / 97",
  // "Superviso / r meeting", "Scheduli / ng", "Actualizad / o:",
  // "Consultand / o los casos", "Avisos publicado / s" and, under an expanded
  // steward in Caseload by steward, "GR-2026-12 / 809".
  it('fits issue references, issue and deadline names and the queue loading lines to whole words', () => {
    const screens = read('./LiveFeatureScreens.tsx');
    expect(screens).toContain("const fit = useWordFit(true, text, styles.eyebrow, 'heading', line);");
    expect(screens).toContain('<CaseReference text={item.reference} line="wrapped" />');
    expect(screens).toContain('<Heading level={3} fitWords>{title}</Heading>');
    expect(screens).toContain('<Body muted fitWords>{updatedMeta}</Body>');
    expect(screens).toContain("<CaseReference text={references.get(item.caseID) ?? 'Issue'} />");
    expect(screens).toContain("<Heading level={3} fitWords>{item.label || t('Step deadline')}</Heading>");
    expect(screens).not.toMatch(/<Text style=\{\[styles\.eyebrow, \{ color: theme\.primary \}\]\}>\{(?:item\.reference|references\.get|row\.reference)/u);
    expect(screens).not.toMatch(/<StateMessage loading (?!fitWords)[^>]*title=\{t\('Loading (?:the queue|deadlines)'\)/u);
  });

  it('fits the posted notices heading and each notice title to whole words', () => {
    const notices = read('./ChapterNoticesScreen.tsx');
    expect(notices).toContain("<Heading level={2} fitWords>{t(archived ? 'Archived notices choice' : 'Posted notices')}</Heading>");
    expect(notices).toContain('<Heading level={3} fitWords>{notice.title}</Heading>');
  });

  it('fits each issue line under an expanded committee member in Caseload by committee member to whole words', () => {
    const caseload = read('./StewardCaseloadCard.tsx');
    expect(caseload).toContain("<Body fitWords>{label}{item.title ? ` · ${item.title}` : ''}");
  });
});
