// #13140: member Home (TodayView) is a lazily loaded view. Suites that render
// the app and look for Home at once preload it here, so it renders without
// suspending, as it does for a member whose Home chunk arrived at boot; the
// signed-in shell's own pieces (rail, palette and the rest) the same way.
const app = await import("../../src/App.jsx");
await Promise.all([app.preloadMemberHome(), app.preloadSignedInShell()]);
import { applyDeviceParityState } from "../../src/lib/deviceParity.js";

// Fixture suites that still exercise Member screens on ?demo=1 must pin the
// hat before render. The ?demo=1 harness entry defaults to Steward; without this
// prime those suites bounce to the steward desk.
export function primeDemoHat(hat = "member") {
  applyDeviceParityState("app.selectedStaffHat", hat);
}
