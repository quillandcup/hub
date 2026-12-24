// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import AttendeePaymentStatus from "@/app/(admin)/admin/events/[slug]/AttendeePaymentStatus";

describe("AttendeePaymentStatus", () => {
  it("shows the headline, and the plan and invoice lines once opened", async () => {
    render(<AttendeePaymentStatus payment={{ kind: "behind", owedCents: 15400, headline: "Behind, owe $154.00", details: ["Payment plan: 1 of 4 paid · Behind: 1 payment, $154.00", "Invoice $616.00: paid"] }} />);

    expect(screen.getByText("Behind, owe $154.00")).toBeInTheDocument();
    await userEvent.click(screen.getByText("Behind, owe $154.00"));
    expect(screen.getByText("Invoice $616.00: paid")).toBeVisible();
  });

  it("shows a paid status plainly", () => {
    render(<AttendeePaymentStatus payment={{ kind: "paid", owedCents: 0, headline: "Paid", details: [] }} />);
    expect(screen.getByText("Paid")).toBeInTheDocument();
  });
});
