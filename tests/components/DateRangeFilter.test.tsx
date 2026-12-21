// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  usePathname: () => "/admin/stats",
}));

import DateRangeFilter from "@/app/(admin)/admin/stats/DateRangeFilter";

describe("DateRangeFilter", () => {
  it("names both date inputs and navigates with the chosen range", () => {
    render(<DateRangeFilter from="2026-01-01" to="2026-03-01" />);

    const from = screen.getByLabelText("From date");
    const to = screen.getByLabelText("To date");
    expect(from).toHaveValue("2026-01-01");
    expect(to).toHaveValue("2026-03-01");

    fireEvent.change(to, { target: { value: "2026-02-01" } });
    expect(push).toHaveBeenLastCalledWith("/admin/stats?from=2026-01-01&to=2026-02-01");
  });
});
