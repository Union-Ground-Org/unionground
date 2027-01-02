// #14696: stand-ins for the decision guide parts, for screen tests that mock
// react-native narrowly. The real parts open the shared sheet, whose window
// insets load react-native-safe-area-context (and so the real react-native);
// their own behaviour is tested in DecisionGuideView.screen.test.tsx and the
// notice composer's guide cases in chapterNotices.screen.test.tsx.
export const decisionGuideViewStandIn = {
  DecisionGuideSlot: () => null,
  DecisionGuideButton: () => null,
  DecisionGuideView: () => null,
  DecisionGuideTimeline: () => null,
};

export const decisionGuideEditorStandIn = {
  DecisionGuideEditorSheet: () => null,
};
