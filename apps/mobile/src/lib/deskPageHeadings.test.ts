import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { expect, it } from 'vitest';
import { nativeCatalogLabel, nativeUiSpanish } from './nativeUiCopy';
import { FEATURE_TITLES } from './featureCatalog';

// App-owned page names only. Member-authored record headings keep their text.
// The English names are the headings shown on Main before ledger 543.
const screens: Record<string, Record<string, readonly string[]>> = {
  'src/features/StewardDeskSectionsScreen.tsx': { StewardDeskSectionsScreen: ['Your issues', 'Worker requests', 'Forms review', 'Broadcasts'] },
  'src/features/FeatureScreen.tsx': { UnbuiltFeatureScreen: Object.values(FEATURE_TITLES), LiveVotingFeature: ['Voting'], ChapterAdminScreen: ['Campaign admin'], LiveHealthFeature: ['Campaign health', 'Health portfolio'], CasesFeature: ['My issues'], ChaptersFeature: ['Campaigns'] },
  'src/features/LiveFeatureScreens.tsx': {
    LiveCampaignsScreen: ['Campaigns'], LiveBeHeardScreen: ['Be heard'], LiveSearchScreen: ['Search'], LiveCaseworkDeskScreen: ['Committee desk'],
    ScopedCaseQueue: ['Active issues', 'Upcoming deadlines', 'Issue queue'],
  },
  'src/features/LiveLivedInScreens.tsx': { LiveEventsScreen: ['Meetings desk', 'Meetings'], LiveRewardsScreen: ['Contributions'], LiveWorkloadScreen: ['Workplace log'], LiveChapterScreen: ['My campaign'], LiveReportsScreen: ['My reports'], LiveStewardAppointmentsScreen: ['One-on-one desk'] },
  'src/features/mi1/OrganizationIntelligenceScreens.tsx': { OrganizationIntelligenceScreen: ['Power map'], CollectiveActionsScreen: ['Collective actions'] },
  'src/features/mi1/IntegrationControlsScreen.tsx': { IntegrationControlsScreen: ['Integrations'] },
  'src/features/mi1/OperationsHealthScreen.tsx': { OperationsHealthScreen: ['Operations'] },
  'src/features/mi1/AnalyticsCoreScreen.tsx': { AnalyticsCoreScreen: ['Organization analytics'] },
  'src/features/mi1/PayToolsScreen.tsx': { PayToolsScreenBody: ['Pay tools'] },
  'src/features/LiveAppointmentsFeature.tsx': { LiveAppointmentsFeature: ['One-on-ones'] },
  'src/features/LeadershipPulseScreen.tsx': { LeadershipPulseContent: ['Pulse'] },
  'src/features/StewardPulseScreen.tsx': { StewardPulseContent: ['Pulse'] },
  'src/features/MemberSupportScreen.tsx': { MemberSupportScreen: ['Worker support'] },
  'src/features/ChapterNoticesScreen.tsx': { NoticeDesk: ['Campaign notices'] },
  'app/mentions.tsx': { MentionList: ['Your mentions'] },
  'app/mfa-challenge.tsx': { MfaChallengeForm: ["You're offline", 'Confirming account security', 'Enter your authenticator code'] },
  'app/task-conversation/[id].tsx': { TaskConversation: ['Task conversation'] },
  'app/_layout.tsx': { NavigationRoot: ['Union Ground is locked'] },
  'app/share-intake.tsx': { OwnedShareIntakeScreen: ['Save shared attachment'] },
};

function titleValues(expression: ts.Expression, dynamic: readonly string[]): readonly string[] | null {
  if (ts.isStringLiteralLike(expression)) return [expression.text];
  if (ts.isIdentifier(expression) && expression.text === 'title') return dynamic;
  if (ts.isConditionalExpression(expression)) {
    const yes = titleValues(expression.whenTrue, dynamic), no = titleValues(expression.whenFalse, dynamic);
    return yes && no ? [...yes, ...no] : null;
  }
  return null;
}

function isSectionHeading(node: ts.JsxElement): boolean {
  return node.openingElement.attributes.properties.some((prop) => {
    if (!ts.isJsxAttribute(prop) || prop.name.getText() !== 'level') return false;
    const value = prop.initializer;
    return Boolean(value && ts.isJsxExpression(value) && value.expression
      && ts.isNumericLiteral(value.expression) && ['2', '3'].includes(value.expression.text));
  });
}

it('walks desk page headings: complete Spanish titles, original English, and no new raw heading', () => {
  const gaps: string[] = [];
  expect(Object.keys(screens)).toHaveLength(19);
  expect(Object.values(screens).reduce((count, functions) => count + Object.keys(functions).length, 0)).toBe(34);
  const census = { headings: 0, labels: 0, authored: 0 };
  const distinct = new Set<string>();
  for (const [path, functions] of Object.entries(screens)) {
    const source = readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
    const ast = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    for (const [name, original] of Object.entries(functions)) {
      const fn = ast.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === name);
      if (!fn?.body) { gaps.push(`${path}:${name}: missing screen`); continue; }
      const english: string[] = [];
      function visit(node: ts.Node) {
        if (ts.isJsxElement(node) && node.openingElement.tagName.getText(ast) === 'Heading' && !isSectionHeading(node)) {
          const children = node.children.filter((child) => !ts.isJsxText(child) || child.text.trim());
          const child = children.length === 1 ? children[0] : null;
          let translated = false;
          let labels: readonly string[] | null = null;
          if (child && ts.isJsxText(child)) labels = [child.text.trim()];
          if (child && ts.isJsxExpression(child) && child.expression) {
            let expression = child.expression;
            if ((name === 'LiveChapterScreen' || name === 'ChapterAdminScreen' || name === 'ChaptersFeature') && ts.isCallExpression(expression)
              && expression.expression.getText(ast) === 'chapterText' && expression.arguments.length === 1 && expression.arguments[0]) {
              expression = expression.arguments[0];
            }
            // The configured English case menu name may replace the catalogue
            // heading. The product's fallback still has to pass this census.
            if (name === 'CasesFeature' && ts.isBinaryExpression(expression)
              && expression.left.getText(ast) === 'organizationLabel' && expression.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) {
              expression = expression.right;
            }
            if (ts.isCallExpression(expression) && ts.isIdentifier(expression.expression) && expression.expression.text === 'catalogLabel') {
              translated = true;
              labels = expression.arguments[0] ? titleValues(expression.arguments[0], original) : null;
            } else labels = titleValues(expression, original);
          }
          const expression = child && ts.isJsxExpression(child) ? child.expression : undefined;
          if (path === 'src/features/LiveLivedInScreens.tsx' && name === 'LiveChapterScreen'
            && expression?.getText(ast) === 'selectedDocument.title') {
            census.authored += 1;
          } else {
            census.headings += 1;
            if (!labels && translated && expression && ts.isCallExpression(expression)
              && path === 'app/mfa-challenge.tsx' && expression.arguments[0]?.getText(ast) === 'copy.title') {
              labels = ["You're offline", 'Confirming account security'];
            }
            if (!labels) gaps.push(path + ':' + name + ': unrecognized page-heading expression');
          }
          if (labels) {
            const location = `${path}:${name}:${ast.getLineAndCharacterOfPosition(node.pos).line + 1}`;
            if (!translated) gaps.push(`${location}: raw page heading`);
            for (const title of labels) {
              census.labels += 1; distinct.add(title);
              english.push(nativeCatalogLabel('en', title));
              if (!Object.hasOwn(nativeUiSpanish, title) || nativeCatalogLabel('es', title) === title || !nativeCatalogLabel('es', title).trim()) {
                gaps.push(`${location}: missing Spanish title ${title}`);
              }
            }
          }
        }
        ts.forEachChild(node, visit);
      }
      visit(fn.body);
      if (JSON.stringify(english) !== JSON.stringify(original)) {
        gaps.push(`${path}:${name}: English titles changed: ${JSON.stringify(english)}`);
      }
    }
  }
  // #12818: the ordinary and article-filtered queues each render the same
  // translated page title, so the number of distinct titles stays the same;
  // #9491 adds Organization groups and #13238 adds Coordinator People ("People" / "Personas").
  // #14530 gives the coordinator queue's four focused views (Active cases,
  // Upcoming deadlines, Escalation funnel, By article cited) their own
  // translated page titles: one more heading and four more distinct titles;
  // #14556 adds the Regional rep desk's resources card.
  // #14665 area 1 adds the Steward desk's Workload intelligence page title.
  // #14665 area 2 adds the steward desk's Email intake page title.
  // #14665 area 5 adds the member's Contract clauses.
  // #14651 adds the Advisor's Region delegation heading.
  // #14665 area 3 adds the Casework hub's title ("Casework hub" / "Centro de casos").
  // #14666 S3 adds the Workplace issues page title ("Asuntos del lugar de trabajo").
  expect(census).toEqual({ headings: 36, labels: 89, authored: 1 });
  // 54 since desks that shared a
  // title (the Advisor and President desks were both Chapter health) now
  // each carry their own; 53 since #13579 area 3 retired Chapter tasks;
  // 55 with #9491's Organization groups and #13238's People titles; 59 with
  // #14530's four focused coordinator queue views; 60 with #14556's Regional
  // rep desk; 61 with #14665 area 1's Workload intelligence; 62 with area 2's Email intake;
  // 63 with area 5's Contract clauses.
  // 64 with #14651's Region delegation.
  // 65 with #14665 area 3's Casework hub.
  // 66 with #14666's Workplace issues.
  expect(distinct.size).toBe(59);
  expect(gaps, gaps.join('\n')).toEqual([]);
});
