import { Suspense, useRef } from "react";
import { ChunkBoundary } from "../../components/ChunkBoundary.jsx";
import { lazyView } from "../../lib/lazyView.js";
import { OrgStartGuideCard } from "./OrgStartGuideCard.jsx";

const OrgStartGuide = lazyView(() => import("./OrgStartGuide.jsx").then((module) => ({ default: module.OrgStartGuide })));

// The page is reloaded only when the person presses Reload (#9132); the
// boundary never reloads it (canReload stays false), so a failed optional
// guide never takes the rest of the staff home with it.
function reloadPage() {
  window.location.reload();
}

// A person with no milestone to move here is not shown the card: it could only
// say that nothing needs them. Somebody who finishes their last
// one while the card is open keeps it, with its answer, until they leave the page.
export function DeferredOrgStartGuide(props) {
  const view = props.guide?.view;
  const page = globalThis.window?.location.pathname ?? "";
  const shownOn = useRef(null);
  if (view && (view.kind !== "guide" || view.canAct)) shownOn.current = page;
  if (shownOn.current !== page) return null;
  return (
    <ChunkBoundary canReload={() => false} fallback={() => <OrgStartGuideCard view={props.guide?.view} loadFailed onReload={reloadPage} />}>
      <Suspense fallback={<OrgStartGuideCard view={props.guide?.view} pending />}>
        <OrgStartGuide {...props} />
      </Suspense>
    </ChunkBoundary>
  );
}
