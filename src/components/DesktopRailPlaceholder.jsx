// What holds the desktop rail's column while the rail (a lazily loaded
// part of the signed-in shell) arrives, so the page does not shift. Its own
// module, so the rail's class name never shares a source file with other
// components' classes (scripts/lib/route-styles.mjs reads class names that
// appear in one file as able to match one element).
export function DesktopRailPlaceholder() {
  return <div className="desktop-rail" aria-hidden="true" />;
}
