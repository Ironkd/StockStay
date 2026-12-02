import { describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Combobox } from "./Combobox";

const options = [
  { value: "1", label: "Cleaning" },
  { value: "2", label: "Kitchen" },
  { value: "3", label: "Bathroom", hint: "Rooms" },
];

function Harness({
  onSelect = vi.fn(),
  onSubmit = vi.fn(),
  allowCreate = false,
}: {
  onSelect?: (v: string) => void;
  onSubmit?: () => void;
  allowCreate?: boolean;
}) {
  const [text, setText] = useState("");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <Combobox
        aria-label="Category"
        inputValue={text}
        onInputChange={setText}
        options={options}
        onSelect={(o) => {
          setText(o.label);
          onSelect(o.value);
        }}
        allowCreate={allowCreate}
      />
    </form>
  );
}

describe("Combobox", () => {
  it("opens on click and lists all options", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    await user.click(screen.getByRole("combobox", { name: "Category" }));
    expect(screen.getAllByRole("option")).toHaveLength(3);
  });

  it("filters as you type, case-insensitively", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(screen.getByRole("combobox"), "KIT");
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Kitchen"]);
  });

  it("selects with the mouse", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<Harness onSelect={onSelect} />);
    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: "Kitchen" }));
    expect(onSelect).toHaveBeenCalledWith("2");
    expect(screen.getByRole("combobox")).toHaveValue("Kitchen");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("selects with arrow keys and Enter without submitting the form", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const onSubmit = vi.fn();
    render(<Harness onSelect={onSelect} onSubmit={onSubmit} />);
    await user.click(screen.getByRole("combobox"));
    await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    expect(onSelect).toHaveBeenCalledWith("2");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("lets Enter submit the form when no option is highlighted", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} />);
    await user.type(screen.getByRole("combobox"), "Kit{Enter}");
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it("offers to create a new value only when nothing matches exactly", async () => {
    const user = userEvent.setup();
    render(<Harness allowCreate />);
    const input = screen.getByRole("combobox");
    await user.type(input, "Garden");
    expect(screen.getByRole("option", { name: "Create “Garden”" })).toBeInTheDocument();
    await user.clear(input);
    await user.type(input, "cleaning");
    expect(screen.queryByRole("option", { name: /Create/ })).not.toBeInTheDocument();
  });

  it("closes the list on Escape without bubbling to a parent", async () => {
    const user = userEvent.setup();
    const parentKey = vi.fn();
    document.addEventListener("keydown", parentKey);
    render(<Harness />);
    await user.click(screen.getByRole("combobox"));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(parentKey).not.toHaveBeenCalled();
    document.removeEventListener("keydown", parentKey);
  });

  it("shows an empty message when nothing matches and creating is off", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(screen.getByRole("combobox"), "zzz");
    expect(screen.getByText("No matches")).toBeInTheDocument();
  });
});
