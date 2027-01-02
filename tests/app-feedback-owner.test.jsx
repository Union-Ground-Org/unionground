import { renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { useFeedbackOwner } from "../src/features/appFeedback/useFeedbackOwner.js";

const client = { rpc: () => null };
const visit = { client, user: "persona", login: "visit-A", scope: "cedar:member" };
const owner = (props) => renderHook((next) => useFeedbackOwner(next.client, next.user, next.login, next.scope), { initialProps: props });

it.each([
  ["login", { login: "visit-B" }], ["person", { user: "other" }], ["chapter or role", { scope: "cedar:steward" }],
])("ends an earlier visit when the %s changes, and keeps it through a plain redraw", (_, change) => {
  const { result, rerender } = owner(visit);
  const first = result.current;
  expect(first.feedbackVisit).toMatchObject({ userId: "persona", lineage: "visit-A" });
  rerender({ ...visit });
  expect(result.current).toBe(first);
  expect(first.feedbackVisit.current()).toBe(true);
  rerender({ ...visit, ...change });
  expect(first.feedbackVisit.current()).toBe(false);
  expect(result.current.feedbackVisit.current()).toBe(true);
});

it("has no owner without a client", () => {
  expect(owner({ ...visit, client: null }).result.current).toBeNull();
});
