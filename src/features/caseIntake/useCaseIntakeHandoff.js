import { useRef, useState } from "react";

// The workspace mounts only the selected section. Keep the handoff on the
// desk until the intake can mount, and retire it when the reader or page leaves.
export function useCaseIntakeHandoff({ api, workspace, section, generation, isScopeCurrent }) {
  const nextKey = useRef(0);
  const [pending, setPending] = useState(null);
  const atIntake = !workspace || workspace.section === section;
  const destination = workspace?.pages.find((page) => page.sectionId === section)?.path;
  if (pending && (pending.generation !== generation || !atIntake)) setPending(null);

  if (typeof api?.openCaseForMember !== "function" || typeof api?.searchCaseMembers !== "function" || (!atIntake && !destination)) return {};

  function startIntake(fields) {
    if (!isScopeCurrent()) return false;
    if (!atIntake) {
      workspace.open(destination);
      // The shell's navigation guard can refuse to leave the source page.
      if (window.location.pathname !== destination) return false;
    }
    setPending({ generation, prefill: { ...fields, key: ++nextKey.current } });
    return true;
  }

  return {
    prefill: atIntake && pending?.generation === generation ? pending.prefill : undefined,
    startIntake,
    promoteDraft: ({ title, notes }) => startIntake({ title, description: notes }),
  };
}
