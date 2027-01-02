import { useIsFocused } from 'expo-router';

import { CollectiveActionsScreen } from './OrganizationIntelligenceScreens';

/** Collective actions as the app opens it: it knows when another page, such as the rights guide, lies over it. */
export function CollectiveActionsPage() {
  return <CollectiveActionsScreen inFront={useIsFocused()} />;
}
