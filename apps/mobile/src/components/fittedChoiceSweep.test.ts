import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// BUG-UNIONGROUND-NATIVE-WORDS-BREAK-MID-WORD-AT-LARGEST-TEXT-20261213 (#14316),
// tooling ledger 1806: the sweep. Each choice below can hold a word wider than
// its line at iOS's largest text size or Android's 200% (in English or Spanish,
// or a name a member typed), so it fits its words and keeps the choice's pill
// corner: the shared Button's `fitWords keepPill` (areas 2a and 2b, #14321 and
// #14322). The learning period's "7 days" is fitted with its sibling "14 days
// (recommended)" so the pair behaves alike (ledger 1807). A caller that drops
// either prop breaks the word between letters or takes the card corner again.
// Each caller is named by its file and its label expression, which line
// numbers would not survive. The Settings phone visibility choices
// (ProfilePhoneCard, #14315) are pinned by their own screen test.
const mobileRoot = join(__dirname, '../..');

type Fitted = { file: string; label: string; fitWords?: string; keepPill?: string };
// `true` for a bare prop; otherwise the prop's expression.
const BARE = 'true';

const FITTED_CHOICES: readonly Fitted[] = [
  { file: 'app/later.tsx', label: "key !== 'in_progress' ? copy[key] : `${copy[key]} (${page?.count ?? (phase === 'loading' ? '…' : '–')})`", keepPill: 'large' },
  { file: 'src/components/ChannelControls.tsx', label: 't(LEVEL_COPY[level].label)' },
  { file: 'src/components/StaffRolePicker.tsx', label: 'catalogLabel(LIVE_STAFF_ROLE_LABELS[role])' },
  { file: 'src/components/TaskQuickAddSheet.tsx', label: 'label' },
  { file: 'src/features/AppointmentBookingCard.tsx', label: 't(APPOINTMENT_TYPE_LABELS[key])' },
  { file: 'src/features/AppointmentBookingCard.tsx', label: "t('Any committee member')" },
  { file: 'src/features/AppointmentBookingCard.tsx', label: 'row.name' },
  { file: 'src/features/CampaignDraftCard.tsx', label: "t('Pulse survey')" },
  { file: 'src/features/CampaignDraftCard.tsx', label: "chapterCopy('My campaign')" },
  { file: 'src/features/CampaignDraftCard.tsx', label: "t('Whole union')" },
  { file: 'src/features/CaseStewardAssignment.tsx', label: "t('Unassigned')" },
  { file: 'src/features/CaseStewardAssignment.tsx', label: "person.fullName ?? t('Unnamed committee member')" },
  { file: 'src/features/CaseStewardAssignment.tsx', label: "t('I confirm this assignment is correct for this issue.')" },
  { file: 'src/features/ChapterInvitationsScreen.tsx', label: 'chapter.name' },
  { file: 'src/features/ChapterNoticesScreen.tsx', label: "t('Archived notices choice')" },
  { file: 'src/features/CoordinatorCaseWritesCard.tsx', label: 'typeLabel(value)' },
  { file: 'src/features/CoordinatorCaseWritesCard.tsx', label: 'directionLabel(value)' },
  // Fitted only above the default text size, where the pair stacks (EventRsvpChoices.tsx).
  { file: 'src/features/EventRsvpChoices.tsx', label: "t(rsvp === 'going' ? 'Going · Selected' : 'Going')", fitWords: 'stacked', keepPill: 'stacked' },
  { file: 'src/features/EventRsvpChoices.tsx', label: 't(rsvp === \'not_going\' ? "Can\'t go · Selected" : "Can\'t go")', fitWords: 'stacked', keepPill: 'stacked' },
  { file: 'src/features/MyReportsCustomizeSheet.tsx', label: 'labels[key]' },
  { file: 'src/features/NativeLearningPeriod.tsx', label: "t('learningPeriod.offer.days14')" },
  // Ledger 1807: fitted with its sibling, so the pair behaves alike at the largest text sizes.
  { file: 'src/features/NativeLearningPeriod.tsx', label: "t('learningPeriod.offer.days7')" },
  { file: 'src/features/NativeUnitSettings.tsx', label: 'unit.name' },
  { file: 'src/features/NativeUnitSettings.tsx', label: 'workloadChoiceText(field, option, language)' },
  { file: 'src/features/NativeUnitSettings.tsx', label: 'workloadStatusText(item, language)' },
  { file: 'src/features/NativeUnitSettings.tsx', label: "chapterCopy('Campaign settings')" },
  { file: 'src/features/NativeUnitSettings.tsx', label: 'item.name' },
  { file: 'src/features/NativeUnitSettings.tsx', label: "controlLabel('inherit', group, active, language)" },
  { file: 'src/features/NativeUnitSettings.tsx', label: "controlLabel('allow', group, allowed[group] === true, language)" },
  { file: 'src/features/NativeUnitSettings.tsx', label: "`${label} ${language === 'es' ? 'visible' : 'shown'}: ${settingVisibility(category.visible, language)}`" },
  { file: 'src/features/NativeUnitSettings.tsx', label: '`${label}: ${settingVisibility(selected, language)}`' },
  { file: 'src/features/NativeUnitSettings.tsx', label: "`${officerPermissionLabel(key, language, chapterTerm)}: ${t(selected ? 'On' : 'Off')}`" },
  { file: 'src/features/NoticeComposer.tsx', label: 'audienceLabel(option)' },
  { file: 'src/features/guideLayers/GuideLayers.tsx', label: "guideText({ key: 'guideEngine.org.continue' })" },
  { file: 'src/features/home/StaffDeskFiguresCard.tsx', label: 't(item.label)' },
  { file: 'src/features/learning/LearningControls.tsx', label: 'option.label' },
  { file: 'src/features/mi1/ConnectionSuggestionsPanel.tsx', label: "tuning ? `${tr('collapse')}: ${tr('tuning')}` : tr('tuneOpen')" },
  { file: 'src/features/mi1/ConnectionSuggestionsPanel.tsx', label: "editing ? tr('close') : data.workspace.profile ? tr('edit') : tr('setup')" },
  { file: 'src/features/mi1/ConnectionSuggestionsPanel.tsx', label: "`${tr(reviewing ? 'collapse' : 'expand')}: ${tr('reviewTitle')}`" },
  { file: 'src/features/mi1/ConnectionSuggestionsPanel.tsx', label: "`${tr('why')}: ${match.displayName}`" },
  { file: 'src/features/mi1/PayToolsScreen.tsx', label: 'open ? closeLabel : openLabel' },
];

type Found = { line: number; props: Map<string, string> };

// Every choice Button (a `selected` prop or the radio role) in a file, with its props as written.
function choiceButtons(file: string): Map<string, Found[]> {
  const path = join(mobileRoot, file);
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const byLabel = new Map<string, Found[]>();
  const visit = (node: ts.Node): void => {
    if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && node.tagName.getText(source) === 'Button') {
      const props = new Map<string, string>();
      for (const property of node.attributes.properties) {
        if (!ts.isJsxAttribute(property)) continue;
        const value = property.initializer;
        props.set(property.name.getText(source), value === undefined ? BARE
          : ts.isJsxExpression(value) && value.expression ? value.expression.getText(source) : value.getText(source));
      }
      if (props.has('selected') || /radio/u.test(props.get('accessibilityRole') ?? '')) {
        const label = props.get('label') ?? '';
        byLabel.set(label, [...(byLabel.get(label) ?? []), { line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, props }]);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return byLabel;
}

const parsed = new Map<string, Map<string, Found[]>>();
const buttonsIn = (file: string) => {
  if (!parsed.has(file)) parsed.set(file, choiceButtons(file));
  return parsed.get(file)!;
};

describe('the fitted choice sweep (ledger 1806)', () => {
  it('names each caller once', () => {
    expect(new Set(FITTED_CHOICES.map(({ file, label }) => `${file}\u0000${label}`)).size).toBe(FITTED_CHOICES.length);
  });

  it.each(FITTED_CHOICES.map((entry) => [`${entry.file} ${entry.label}`, entry] as const))('%s fits its words and keeps its pill', (_name, { file, label, fitWords = BARE, keepPill = BARE }) => {
    const found = buttonsIn(file).get(label) ?? [];
    expect(found, `${file}: one choice Button labelled {${label}}`).toHaveLength(1);
    const { line, props } = found[0]!;
    expect(props.get('fitWords'), `${file}:${line} fitWords`).toBe(fitWords);
    expect(props.get('keepPill'), `${file}:${line} keepPill`).toBe(keepPill);
  });
});
