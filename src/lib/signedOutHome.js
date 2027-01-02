// Union Ground's front door is the public Learn page at "/", which the entry
// bundle already carries (src/AppRouter.jsx), so no signed-out visit opens a
// separate Home. The shell's boot script (scripts/member-shell-build.mjs) reads
// this rule.
export function opensSignedOutHome() {
  return false;
}
