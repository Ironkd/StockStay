import { describe, expect, it } from "vitest";
import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QuantityField } from "./QuantityField";

function Harness(props: Partial<React.ComponentProps<typeof QuantityField>>) {
  const [value, setValue] = useState("");
  return <QuantityField value={value} onChange={setValue} {...props} />;
}

describe("QuantityField", () => {
  it("asks for an item first when the unit isn't known yet", () => {
    render(<Harness />);
    expect(screen.getByText("Choose an item first.")).toBeInTheDocument();
    expect(screen.queryByText("items")).not.toBeInTheDocument();
  });

  it("counted items: unit inside the box, and what a pack holds", async () => {
    const user = userEvent.setup();
    render(<Harness unitCode="ea" packSize={24} />);
    expect(screen.getByText("Counted as single items. Each pack holds 24.")).toBeInTheDocument();
    expect(screen.getByText("items")).toBeInTheDocument();
    await user.type(screen.getByRole("spinbutton"), "1");
    expect(screen.getByText("item")).toBeInTheDocument(); // singular
  });

  it("doesn't mention a pack for single items", () => {
    render(<Harness unitCode="ea" packSize={1} />);
    expect(screen.getByText("Counted as single items.")).toBeInTheDocument();
  });

  it("volume: names the unit, the pack's total, and what the typed amount is in packs", async () => {
    const user = userEvent.setup();
    render(<Harness unitCode="ml" packSize={2250} />);
    expect(screen.getByText("Counted in millilitres. One pack is 2,250 ml in total.")).toBeInTheDocument();
    await user.type(screen.getByRole("spinbutton"), "750");
    expect(screen.getByText(/That’s 0\.33 of a pack\./)).toBeInTheDocument();
    expect(screen.getByText("ml")).toBeInTheDocument();

    await user.clear(screen.getByRole("spinbutton"));
    await user.type(screen.getByRole("spinbutton"), "4500");
    expect(screen.getByText(/That’s 2 packs\./)).toBeInTheDocument();
  });

  it("spells out litres instead of a bare 'l'", () => {
    render(<Harness unitCode="l" packSize={5} />);
    expect(screen.getByText("Counted in litres. One pack is 5 litres in total.")).toBeInTheDocument();
    expect(screen.getByText("litres")).toBeInTheDocument();
  });

  it("compact mode keeps the unit but drops the helper line", () => {
    render(<Harness unitCode="ml" packSize={2250} compact />);
    expect(screen.getByText("ml")).toBeInTheDocument();
    expect(screen.queryByText(/Counted in/)).not.toBeInTheDocument();
  });

  it("links the helper text to the input for screen readers", () => {
    render(<Harness unitCode="ea" packSize={6} />);
    const input = screen.getByRole("spinbutton");
    const describedBy = input.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy!)?.textContent).toMatch(/single items/);
  });
});
