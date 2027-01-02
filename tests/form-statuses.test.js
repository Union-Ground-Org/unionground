import { describe, expect, it } from "vitest";
import { isFormInProgress } from "../src/lib/formStatuses.js";

describe("member form progress", () => {
  it.each(["draft", "returned"])("counts %s as in progress", (status) => {
    expect(isFormInProgress({ status })).toBe(true);
  });

  it.each(["submitted", "in_review", "approved", "rejected"])("does not count %s as in progress", (status) => {
    expect(isFormInProgress({ status })).toBe(false);
  });
});
