import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { FormField } from "./FormField";

describe("FormField help text", () => {
  it("shows the help line and links it to the control", () => {
    render(
      <FormField label="Markup" help="Percentage added to what you paid when billing the client.">
        {(inputProps) => <input {...inputProps} />}
      </FormField>
    );
    const input = screen.getByLabelText("Markup");
    const help = screen.getByText("Percentage added to what you paid when billing the client.");
    expect(help).toBeInTheDocument();
    expect(input.getAttribute("aria-describedby")).toBe(help.id);
  });

  it("links both the help and the error when both are present", () => {
    render(
      <FormField label="Markup" help="A short hint" error="Enter a number">
        {(inputProps) => <input {...inputProps} />}
      </FormField>
    );
    const input = screen.getByLabelText("Markup");
    const ids = (input.getAttribute("aria-describedby") ?? "").split(" ");
    expect(ids).toHaveLength(2);
    expect(document.getElementById(ids[0])).toHaveTextContent("A short hint");
    expect(document.getElementById(ids[1])).toHaveTextContent("Enter a number");
  });

  it("links only the error when there is no help, and nothing when neither is given", () => {
    const { rerender } = render(
      <FormField label="Name" error="Required">
        {(inputProps) => <input {...inputProps} />}
      </FormField>
    );
    const errorId = screen.getByText("Required").id;
    expect(screen.getByLabelText("Name").getAttribute("aria-describedby")).toBe(errorId);

    rerender(
      <FormField label="Name">{(inputProps) => <input {...inputProps} />}</FormField>
    );
    expect(screen.getByLabelText("Name").hasAttribute("aria-describedby")).toBe(false);
  });
});
