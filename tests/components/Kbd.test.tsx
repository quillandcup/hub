// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import CalendarWeekNav from "@/components/CalendarWeekNav";
import Modal from "@/components/Modal";

afterEach(() => cleanup());

describe("Kbd where it is used", () => {
  it("Modal's close button shows Esc and declares the shortcut", () => {
    const { getByRole } = render(<Modal isOpen onClose={() => {}} title="Stats">body</Modal>);
    const close = getByRole("button", { name: "Close" });
    expect(close).toHaveAttribute("aria-keyshortcuts", "Escape");
    expect(close.querySelector("kbd")).toHaveTextContent("Esc");
  });

  it("the calendar week links show t, p and n", () => {
    const { getByRole } = render(<CalendarWeekNav todayHref="/c" prevHref="/c?week=a" nextHref="/c?week=b" />);
    expect(getByRole("link", { name: "Today" }).querySelector("kbd")).toHaveTextContent("T");
    expect(getByRole("link", { name: "← Previous" }).querySelector("kbd")).toHaveTextContent("P");
    expect(getByRole("link", { name: "Next →" }).querySelector("kbd")).toHaveTextContent("N");
  });
});
