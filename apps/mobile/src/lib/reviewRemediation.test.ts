import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { nativeCatalogLabel } from './nativeUiCopy';

function source(path: string) {
  return readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
}

describe('exact-head mobile review remediation', () => {
  it('does not present navigation affordances for live notifications without destinations', () => {
    const notifications = source('../../app/notifications.tsx');
    expect(notifications).toContain('NotificationContent');
    expect(notifications).not.toContain('disabled={!item.href}');
    expect(notifications).not.toContain('accessibilityLabel={`Open ${item.title}`}');
  });

  it('keeps worker preview channels and unread totals inside the worker boundary', () => {
    const rail = source('../components/ChapterRail.tsx');
    const home = source('../../app/(tabs)/home.tsx');
    const campaign = source('../../app/(tabs)/campaign.tsx');
    expect(rail).toContain("previewHat !== 'member' || !channel.locked");
    expect(home).toContain("previewHat !== 'member' || !channel.locked");
    // Organizing-only tools (handshakes, the power map) stay off the Worker hat.
    expect(campaign).toContain("destinations.filter((item) => !item.organizingHatsOnly || organizingHat)");
    expect(campaign).toContain("{ title: 'Campaign handshakes', body: 'Requests between campaigns, signatures, and bounded sharing.', href: '/feature/partners', icon: 'link', organizingHatsOnly: true }");
  });

  it('removes dead demo controls and exposes accessibility labels on accessible elements', () => {
    const pulse = source('../features/PulseScreen.tsx');
    const channel = source('../../app/channel/[id].tsx');
    expect(pulse).not.toContain('+ Add a tag');
    expect(pulse).toMatch(/accessible[\s\S]{0,80}accessibilityLabel=\{`\$\{option\.label\}/);
    expect(pulse).toMatch(/accessible[\s\S]{0,80}accessibilityLabel=\{`\$\{row\.label\}: \$\{row\.value\}/);
    expect(channel).toContain("<View accessible style={styles.newDivider} accessibilityLabel={t('New messages')}>");
  });

  it('keys live function reads to campaign identity and resolves a missing sister campaign as empty', () => {
    const feature = `${source('../features/FeatureScreen.tsx')}\n${source('../features/LiveAppointmentsFeature.tsx')}\n${source('../features/LiveFeatureScreens.tsx')}`;
    // #8630: the chapter casework read moved from the generic screen to the desks' own hook.
    // LEDGER-1056: #12352 gave the Casework desk a look-ahead read (one extra row says
    // whether older cases exist). Both reads take the chapter, and the hook reads again
    // whenever the chapter changes, and since #16739 also when a role the person held ends.
    expect(feature).toContain('const read = lookahead ? loadChapterCasesWithMore(chapterID) : loadChapterCases(chapterID).then((rows) => ({ rows, more: false }));');
    expect(feature).toContain('}, [chapterID, held, lookahead, reload]);');
    expect(feature).toContain('const { chapterID, cases, more, error, retry } = useChapterCases(true, held);');
    // Older pages continue the same chapter's list from the newest page and the cursor.
    expect(feature).toContain('loadEarlierChapterCases(chapterID, newest, started ? cursor : null)');
    // Every chapter case read refuses a missing chapter instead of reading another
    // chapter's cases, and filters by the chapter it was given.
    const caseQueue = source('../services/chapterCaseQueue.ts');
    for (const reader of ['async function readChapterCases(', 'export async function loadEarlierChapterCases(']) {
      const body = caseQueue.slice(caseQueue.indexOf(reader), caseQueue.indexOf('\n}\n', caseQueue.indexOf(reader)));
      expect(body, reader).toMatch(/^[^\n]*\{\n {2}if \(!chapterID\) throw new Error\('Select a campaign before loading (?:issues|issue work)\.'\);/);
      expect(body, reader).toContain(".eq('chapter_id', chapterID)");
    }
    // Voting reads refresh for changes to the chapter, demo role or captured session.
    expect(source('../features/FeatureScreen.tsx')).toContain('}, [chapterID, reload, sampleHat, writer, setLimits, setBallots, setSelected, setPicks, setError, setRemovalDetails, setRemovalDetailsFailed]);');
    expect(feature).toMatch(/if \(!chapterID\) \{[\s\S]{0,140}setItems\(\[\]\);[\s\S]{0,80}setTargets\(\[\]\);/);
    expect(feature).toContain('historyRequest.current += 1;');
    expect(feature).toMatch(/if \(request === historyRequest\.current\) \{[\s\S]{0,80}setHistory\(nextHistory\);/);
    expect(feature).toContain('const request = historyRequest.current;');
    expect(feature).toContain('nextBefore: older.nextBefore');
  });

  // Ledger 173: the Casework desk shows this refusal through catalogLabel, so a
  // Spanish reader with no chapter selected needs its Spanish line.
  it('says the no-chapter issue work refusal in Spanish', () => {
    const refusal = 'Select a campaign before loading issue work.';
    expect(source('../services/chapterCaseQueue.ts')).toContain(`throw new Error('${refusal}');`);
    expect(source('../features/LiveFeatureScreens.tsx')).toContain('<Body muted>{catalogLabel(error)}</Body>');
    expect(nativeCatalogLabel('es', refusal)).toBe('Selecciona una campaña antes de cargar los asuntos.');
    expect(nativeCatalogLabel('en', refusal)).toBe(refusal);
  });

  it('routes password-authenticated staff into the MFA challenge', () => {
    const signIn = source('../../app/sign-in.tsx');
    expect(signIn).toContain("if (mode === 'mfaRequired')");
    expect(signIn).toContain('<Redirect href="/mfa-challenge" />');
  });


  it('keeps the SAMPLE demo visible before the scrollable sign-in form', () => {
    const signIn = source('../../app/sign-in.tsx');
    const provider = source('../state/AppProvider.tsx');
    expect(signIn).toContain('ScrollView, StyleSheet');
    expect(signIn).toContain('contentContainerStyle={[styles.content, usesAccessibilityType ? styles.accessibilityTypeContent : null]}');
    expect(signIn).toContain('keyboardShouldPersistTaps="handled"');
    expect(signIn).toContain('label="Try the demo"');
    expect(signIn.indexOf('{!liveSample && previewAllowed ?')).toBeLessThan(signIn.indexOf('<View style={styles.form}>'));
    expect(provider).toContain('const previewAllowed = mobileConfig.previewEnabled;');
    expect(provider).toContain("if (!supabase) {\n      // Preview is an explicit choice beside sign-in");
    expect(provider).toMatch(/if \(data\.session\) \{[\s\S]{0,420}setSession\(data\.session\);[\s\S]{0,120}await revalidateAuthenticatedSession\(data\.session\);/);
    expect(provider).not.toContain('establishSession(data.session, true)');
    expect(provider).not.toMatch(/if \(previewAllowed\)[\s\S]{0,180}setMode\('preview'\)/);
  });
});
