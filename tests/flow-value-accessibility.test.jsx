import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FlowValue } from "../src/components/FlowValue.jsx";

describe("rolling stats with the production number component", () => {
  it("keeps accessible plain text in browsers without animation support and updates to zero", () => {
    const { container, rerender } = render(<FlowValue value="$12.50k" />);
    expect(screen.getByText("$12.50k")).toBeInTheDocument();
    expect(container.querySelector("number-flow-react")).toBeNull();
    rerender(<FlowValue value="$0.00k" />);
    expect(screen.getByText("$0.00k")).toBeInTheDocument();
    expect(container.textContent).toBe("$0.00k");
  });

});
