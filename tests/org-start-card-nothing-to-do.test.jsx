// Grade of December 24, 2026: a Grievance coordinator's desk opened under
// "Finish setting up ... Nothing here needs you; an Admin finishes the rest."
// The organization's setup card is for people with a milestone they can move.
import { render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { DeferredOrgStartGuide } from "../src/features/onboardingGuideEngine/DeferredOrgStartGuide.jsx";
import { orgStartGuide } from "../src/features/onboardingGuideEngine/orgStart.js";
// The card loads this file late; having it here keeps the wait below short on a busy machine.
import "../src/features/onboardingGuideEngine/OrgStartGuide.jsx";

const payload = (viewer) => ({
  state: "active", organizationName: "Tamarack Valley", viewer, people: [],
  milestones: [{ id: "structure", checks: [{ id: "chapters", done: true, count: 6, adminOnly: true }, { id: "worksites", done: false, count: 0, adminOnly: true }] }],
});
const COORDINATOR = { isAdmin: false, canNameContacts: false };
const view = (viewer, reachable) => orgStartGuide(payload(viewer), { reachable }).view;
const nowhere = () => false;
const everywhere = () => true;
const tree = (guideView, lang = "en") => <LanguageProvider lang={lang}><DeferredOrgStartGuide guide={{ view: guideView }} /></LanguageProvider>;

// Until that file is here the card shows a busy button of the same name, and then another button takes its
// place: the busy one could leave the page between finding it and checking it (merge queue, January 1, 2027).
const loadedButton = () => screen.findByRole("button", { name: "Continue setup", busy: false });

afterEach(() => window.history.replaceState({}, "", "/"));

it.each(["en", "es"])("leaves the card out for a person with no milestone to move in %s", (lang) => {
  window.history.replaceState({}, "", "/m/coordinator");
  const { container } = render(tree(view(COORDINATOR, nowhere), lang));
  expect(container).toBeEmptyDOMElement();
});

it("keeps it for a person who can move one, an Admin, and the finished celebration", async () => {
  const { rerender } = render(tree(view(COORDINATOR, everywhere)));
  expect(await loadedButton()).toBeVisible();
  rerender(tree(view({ isAdmin: true, canNameContacts: true }, nowhere)));
  expect(await loadedButton()).toBeVisible();
  rerender(tree(orgStartGuide({ state: "live", organizationName: "Tamarack Valley" }).view));
  expect(await screen.findByRole("heading", { name: "Tamarack Valley is live" })).toBeVisible();
});

it("stays with its answer when the last milestone is finished on it, and is gone on the next page", async () => {
  window.history.replaceState({}, "", "/m/coordinator");
  const { container, rerender } = render(tree(view(COORDINATOR, everywhere)));
  await loadedButton();
  rerender(tree(view(COORDINATOR, nowhere)));
  expect(await screen.findByText("Nothing here needs you; an Admin finishes the rest.")).toBeVisible();
  window.history.replaceState({}, "", "/m/steward");
  rerender(tree(view(COORDINATOR, nowhere)));
  expect(container).toBeEmptyDOMElement();
});
