import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CountingField } from "./CountingField";
import type { UnitOfMeasure } from "../../types";

const unit = (code: string, dimension: string): UnitOfMeasure =>
  ({ id: `u-${code}`, code, name: code, dimension }) as UnitOfMeasure;

const units = [
  unit("ea", "count"),
  unit("ml", "volume"),
  unit("l", "volume"),
  unit("fl_oz", "volume"),
  unit("gal", "volume"),
  unit("g", "mass"),
  unit("kg", "mass"),
  unit("oz", "mass"),
  unit("lb", "mass"),
];

function optionTexts() {
  return Array.from(screen.getByLabelText("Measured in").querySelectorAll("option")).map((o) => o.textContent);
}

describe("CountingField: measurement units", () => {
  it("offers metric units to a metric team", () => {
    render(<CountingField units={units} unitId="u-ml" onChange={vi.fn()} unitSystem="metric" />);
    expect(optionTexts()).toEqual(["Millilitres (ml)", "Litres (l)"]);
  });

  it("offers US units to a US team", () => {
    render(<CountingField units={units} unitId="u-fl_oz" onChange={vi.fn()} unitSystem="us" />);
    expect(optionTexts()).toEqual(["Fluid ounces (fl oz)", "Gallons (gal)"]);
  });

  it("offers everything when the team chose both", () => {
    render(<CountingField units={units} unitId="u-ml" onChange={vi.fn()} unitSystem="both" />);
    expect(optionTexts()).toEqual(["Millilitres (ml)", "Litres (l)", "Fluid ounces (fl oz)", "Gallons (gal)"]);
  });

  it("never hides the unit an existing item already uses, even from the other system", () => {
    render(<CountingField units={units} unitId="u-ml" onChange={vi.fn()} unitSystem="us" />);
    expect(optionTexts()).toEqual(["Fluid ounces (fl oz)", "Gallons (gal)", "Millilitres (ml)"]);
    expect(screen.getByLabelText("Measured in")).toHaveValue("ml");
  });

  it("starts a US team's new liquid in fluid ounces and weight in ounces", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<CountingField units={units} unitId="u-ea" onChange={onChange} unitSystem="us" />);
    await user.click(screen.getByRole("radio", { name: /By volume/ }));
    expect(onChange).toHaveBeenLastCalledWith("u-fl_oz");
    await user.click(screen.getByRole("radio", { name: /By weight/ }));
    expect(onChange).toHaveBeenLastCalledWith("u-oz");
  });

  it("starts a metric (or 'both') team's new liquid in millilitres, as it always did", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<CountingField units={units} unitId="u-ea" onChange={onChange} unitSystem="both" />);
    await user.click(screen.getByRole("radio", { name: /By volume/ }));
    expect(onChange).toHaveBeenLastCalledWith("u-ml");
  });

  it("uses the signed-in team's choice when none is passed in (defaults to both without a provider)", () => {
    render(<CountingField units={units} unitId="u-ml" onChange={vi.fn()} />);
    expect(optionTexts()).toHaveLength(4);
  });
});
