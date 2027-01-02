import { DEFAULT_DEMO_ORIGIN } from "./demoOrigin.js";

const PRACTICE_FEATURES = Object.freeze({
  home: { path: "/m", view: "today" },
  rights: { path: "/m/rights", view: "rights" },
  events: { path: "/m/events", view: "events" },
  messages: { path: "/m/messages", view: "messages" },
  "member-support": { path: "/m", view: "today", exercise: true },
  pulse: { path: "/m", view: "today", exercise: true },
  ballots: { path: "/m", view: "today", exercise: true },
  settings: { path: "/m", view: "today", exercise: true },
});
const isPracticeLocale = (locale) => locale === "en" || locale === "es";

// A public exercise identifier, not a role selection. Keep this allowlist
// paired with the web guide catalogue (covered by demo-guide-entry.test.js).
const STAFF_EXERCISES = Object.freeze({
  steward: ["casework"],
  coordinator: ["casework"],
  advisor: ["chapter-health"],
  admin: ["people", "units"],
  vp: ["leadership", "units"],
});
function isStaffExercise(stepId) {
  if (typeof stepId !== "string") return false;
  const [role, feature, extra] = stepId.split(".");
  return extra === undefined && Object.hasOwn(STAFF_EXERCISES, role)
    && (feature === "messages" || feature === "settings" || STAFF_EXERCISES[role].includes(feature));
}

function practicePath(feature, locale) {
  const params = new URLSearchParams({ practice: `member-${feature}`, lang: locale });
  return `${PRACTICE_FEATURES[feature].path}?${params}`;
}

export function guidePracticeHref(feature, locale) {
  if (!Object.hasOwn(PRACTICE_FEATURES, feature)) return null;
  return DEFAULT_DEMO_ORIGIN + practicePath(feature, isPracticeLocale(locale) ? locale : "en");
}

function staffPracticePath(stepId, locale) {
  return `/m?${new URLSearchParams({ practice: `staff-${stepId}`, lang: locale })}`;
}

export function staffGuidePracticeHref(stepId, locale) {
  return isStaffExercise(stepId) ? DEFAULT_DEMO_ORIGIN + staffPracticePath(stepId, isPracticeLocale(locale) ? locale : "en") : null;
}

export function readGuidePractice(location) {
  if (location?.origin !== DEFAULT_DEMO_ORIGIN) return null;
  const params = new URLSearchParams(location.search);
  const guides = params.getAll("practice");
  const locales = params.getAll("lang");
  if (guides.length !== 1 || locales.length !== 1 || !isPracticeLocale(locales[0])) return null;
  const [guide] = guides;
  const [locale] = locales;
  // Normal in-app navigation can restore the route with these two riders.
  // Neither enters SAMPLE nor participates in the guide's identity.
  params.delete("practice");
  params.delete("lang");
  const demo = params.getAll("demo");
  const shell = params.getAll("shell");
  if (demo.length > 1 || (demo.length === 1 && demo[0] !== "1")
      || shell.length > 1 || (shell.length === 1 && shell[0] !== "alt" && shell[0] !== "classic")) return null;
  params.delete("demo");
  params.delete("shell");
  if (params.toString() !== "") return null;
  if (guide.startsWith("staff-")) {
    const staffStepId = guide.slice("staff-".length);
    return location.pathname === "/m" && !location.hash && isStaffExercise(staffStepId)
      ? { staffStepId, locale, path: staffPracticePath(staffStepId, locale), view: "today", exercise: true }
      : null;
  }
  if (!guide.startsWith("member-")) return null;
  const feature = guide.slice("member-".length);
  if (!Object.hasOwn(PRACTICE_FEATURES, feature)) return null;
  const { path, view, exercise } = PRACTICE_FEATURES[feature];
  return path === location.pathname && (!exercise || !location.hash)
    ? { feature, locale, path: practicePath(feature, locale), view, ...(exercise && { exercise }) }
    : null;
}
