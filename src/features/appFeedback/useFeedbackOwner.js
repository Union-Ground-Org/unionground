import { useMemo } from "react";
import { useRequestGeneration } from "../../lib/useRequestGeneration.js";

// Bind the existing person-bound writer to one login and composing scope.
// This guard is local to the component, never persisted or sent.
export function useFeedbackOwner(client, userId, lineage, scope) {
  const requests = useRequestGeneration(JSON.stringify([userId, lineage, scope]));
  return useMemo(() => client && ({
    ...client,
    feedbackVisit: { userId, lineage, current: () => requests.capture().isCurrent() },
  }), [client, userId, lineage, requests]);
}
