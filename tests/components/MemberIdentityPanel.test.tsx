// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import MemberIdentityPanel from "@/app/(admin)/admin/members/[id]/MemberIdentityPanel";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, refresh }),
}));

const aliases = [{ id: "alias-1", alias: "Ivy Larkspur", source: "admin", active: true }];

beforeEach(() => {
  refresh.mockReset();
  vi.restoreAllMocks();
});

describe("MemberIdentityPanel", () => {
  it("saves the legal name with the keep-as-pen-name checkbox on by default", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ member: { name: "Wren Bramblewood", display_name: "Ivy Larkspur" }, aliases }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemberIdentityPanel
        memberId="member-1"
        name="Ivy Larkspur"
        displayName={null}
        hasKajabiId={true}
        email="ivy@example.com"
        emailAliases={[]}
        nameAliases={[]}
      />
    );

    const input = screen.getByDisplayValue("Ivy Larkspur");
    // The name field has a name of its own for a screen reader, as the email fields do.
    expect(screen.getByRole("textbox", { name: "Name" })).toBe(input);
    await userEvent.clear(input);
    await userEvent.type(input, "Wren Bramblewood");

    const checkbox = await screen.findByRole("checkbox");
    expect(checkbox).toBeChecked();

    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/admin/members/member-1",
        expect.objectContaining({ method: "PATCH" })
      )
    );
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).toEqual({ name: "Wren Bramblewood", keepOldNameAsPenName: true });
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("shows an error and does not refresh when the Kajabi push fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, json: async () => ({ error: "Kajabi is down" }) })
    );

    render(
      <MemberIdentityPanel
        memberId="member-1"
        name="Ivy Larkspur"
        displayName={null}
        hasKajabiId={true}
        email="ivy@example.com"
        emailAliases={[]}
        nameAliases={[]}
      />
    );

    const input = screen.getByDisplayValue("Ivy Larkspur");
    await userEvent.clear(input);
    await userEvent.type(input, "Wren Bramblewood");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Kajabi is down")).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("sets a pen name as the default display name", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ member: { name: "Wren Bramblewood", display_name: "Ivy Larkspur" }, aliases }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemberIdentityPanel
        memberId="member-1"
        name="Wren Bramblewood"
        displayName={null}
        hasKajabiId={true}
        email="ivy@example.com"
        emailAliases={[]}
        nameAliases={aliases}
      />
    );

    // The accessible name starts with the words on the button (WCAG 2.5.3, Label in Name): the pen name and where it came from.
    const useButton = screen.getByRole("button", { name: "Ivy Larkspur admin added: use as the default pen name" });
    expect(useButton.getAttribute("aria-label")).toContain((useButton.textContent ?? "").trim());
    await userEvent.click(useButton);

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/admin/members/member-1",
        expect.objectContaining({ method: "PATCH" })
      )
    );
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).toEqual({ displayName: "Ivy Larkspur" });
  });

  it("clears the default pen name via 'Use legal name instead'", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ member: { name: "Wren Bramblewood", display_name: null }, aliases }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemberIdentityPanel
        memberId="member-1"
        name="Wren Bramblewood"
        displayName="Ivy Larkspur"
        hasKajabiId={true}
        email="ivy@example.com"
        emailAliases={[]}
        nameAliases={aliases}
      />
    );

    await userEvent.click(screen.getByRole("button", { name: "Use legal name instead" }));

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).toEqual({ displayName: null });
  });

  it("adds a new pen name", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ member: { name: "Wren Bramblewood", display_name: null }, aliases }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemberIdentityPanel
        memberId="member-1"
        name="Wren Bramblewood"
        displayName={null}
        hasKajabiId={true}
        email="ivy@example.com"
        emailAliases={[]}
        nameAliases={[]}
      />
    );

    const input = screen.getByPlaceholderText("e.g. River Wilde");
    await userEvent.type(input, "River Wilde");
    await userEvent.click(screen.getByRole("button", { name: "Add" }));

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).toEqual({ newPenName: "River Wilde" });
  });

  it("removes a pen name", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true }) });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemberIdentityPanel
        memberId="member-1"
        name="Wren Bramblewood"
        displayName={null}
        hasKajabiId={true}
        email="ivy@example.com"
        emailAliases={[]}
        nameAliases={aliases}
      />
    );

    await userEvent.click(screen.getByRole("button", { name: "Remove pen name Ivy Larkspur" }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith("/api/admin/aliases/alias-1", expect.objectContaining({ method: "DELETE" }))
    );
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  const emailAliases = [
    { id: "ea-1", alias_email: "old@example.com", source: "auto_detected", active: true },
    { id: "ea-2", alias_email: "zoom@example.com", source: "manual", active: false },
  ];

  function renderWithEmails(props: Partial<React.ComponentProps<typeof MemberIdentityPanel>> = {}) {
    return render(
      <MemberIdentityPanel
        memberId="member-1"
        name="Wren Bramblewood"
        displayName={null}
        hasKajabiId={true}
        email="wren@example.com"
        emailAliases={emailAliases}
        nameAliases={[]}
        {...props}
      />
    );
  }

  function okFetch(data: Record<string, unknown> = {}) {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => data });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  it("shows the member's email and their other emails with source and state", () => {
    renderWithEmails();

    expect(screen.getByDisplayValue("wren@example.com")).toBeInTheDocument();
    expect(screen.getByText("old@example.com")).toBeInTheDocument();
    expect(screen.getByText(/previous email/)).toBeInTheDocument();
    expect(screen.getByText(/inactive/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Deactivate old@example.com" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reactivate zoom@example.com" })).toBeInTheDocument();
  });

  it("says whether an email change goes to Kajabi", () => {
    const { unmount } = renderWithEmails();
    expect(screen.getByText(/updates the address they sign in with and the contact's email in Kajabi/)).toBeInTheDocument();
    unmount();
    renderWithEmails({ hasKajabiId: false });
    expect(screen.getByText(/so Kajabi is untouched/)).toBeInTheDocument();
  });

  it("changes the primary email", async () => {
    const fetchMock = okFetch();
    renderWithEmails();

    const saveEmail = screen.getByRole("button", { name: "Save email" });
    expect(saveEmail).toBeDisabled();

    const input = screen.getByDisplayValue("wren@example.com");
    await userEvent.clear(input);
    await userEvent.type(input, "wren.new@example.com");
    await userEvent.click(saveEmail);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ email: "wren.new@example.com" });
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("treats a case-only change as no change", async () => {
    renderWithEmails();
    const input = screen.getByDisplayValue("wren@example.com");
    await userEvent.clear(input);
    await userEvent.type(input, "Wren@Example.com");
    expect(screen.getByRole("button", { name: "Save email" })).toBeDisabled();
  });

  it("adds another email", async () => {
    const fetchMock = okFetch();
    renderWithEmails();

    await userEvent.type(screen.getByRole("textbox", { name: "Add another email" }), "pen@example.com");
    await userEvent.click(screen.getByRole("button", { name: "Add email" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ newEmailAlias: "pen@example.com" });
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("makes another email primary after confirming, and offers it only for active emails", async () => {
    const fetchMock = okFetch({ member: { email: "old@example.com" } });
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
    renderWithEmails();
    expect(screen.queryByRole("button", { name: "Make primary: zoom@example.com" })).not.toBeInTheDocument();

    const button = screen.getByRole("button", { name: "Make primary: old@example.com" });
    // The accessible name starts with the words on the button (WCAG 2.5.3, Label in Name), so voice control "click Make primary" works.
    expect(button.getAttribute("aria-label")).toContain(button.textContent ?? "");
    await userEvent.click(button);
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("old@example.com"));
    expect(fetchMock).not.toHaveBeenCalled();

    await userEvent.click(button);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ email: "old@example.com" });
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(screen.getByDisplayValue("old@example.com")).toBeInTheDocument();
  });

  it("shows why making an email primary was refused", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, json: async () => ({ error: "That email already has a sign-in account. Merge or remove it first." }) }));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderWithEmails();

    await userEvent.click(screen.getByRole("button", { name: "Make primary: old@example.com" }));
    expect(await screen.findByText(/already has a sign-in account/)).toBeInTheDocument();
    expect(screen.getByDisplayValue("wren@example.com")).toBeInTheDocument();
  });

  describe("when Kajabi already has another contact with the address", () => {
    const refusal = (kajabiConflict: Record<string, unknown>) => ({
      ok: false,
      json: async () => ({ error: "Kajabi contact dup1 already has that email.", kajabiConflict }),
    });

    it("offers to delete an empty duplicate, then retries the change with the same address", async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(refusal({ contactId: "dup1", memberId: null, memberName: null, empty: true }))
        .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true }) })
        .mockResolvedValueOnce({ ok: true, json: async () => ({ member: { email: "old@example.com" } }) });
      vi.stubGlobal("fetch", fetchMock);
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
      renderWithEmails();

      await userEvent.click(screen.getByRole("button", { name: "Make primary: old@example.com" }));
      expect(await screen.findByText(/Kajabi contact dup1 already has that email/)).toBeInTheDocument();

      await userEvent.click(screen.getByRole("button", { name: "Delete the empty Kajabi contact and try again" }));
      expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining("Delete Kajabi contact dup1"));
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
      expect(fetchMock.mock.calls[1][0]).toBe("/api/admin/members/member-1/delete-empty-kajabi-contact");
      expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ contactId: "dup1", email: "old@example.com" });
      expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toEqual({ email: "old@example.com" });
      await waitFor(() => expect(refresh).toHaveBeenCalled());
      expect(screen.queryByText(/Kajabi contact dup1/)).not.toBeInTheDocument();
    });

    it("offers nothing to delete for a contact that has things attached or is linked to a member", async () => {
      vi.spyOn(window, "confirm").mockReturnValue(true);
      const fetchMock = vi.fn().mockResolvedValue(refusal({ contactId: "dup1", memberId: "member-2", memberName: "Grace Example", empty: false }));
      vi.stubGlobal("fetch", fetchMock);
      renderWithEmails();

      await userEvent.click(screen.getByRole("button", { name: "Make primary: old@example.com" }));
      expect(await screen.findByText(/Kajabi contact dup1 already has that email/)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Delete the empty Kajabi contact/ })).not.toBeInTheDocument();
    });

    it("stays put when the delete itself is refused", async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(refusal({ contactId: "dup1", memberId: null, memberName: null, empty: true }))
        .mockResolvedValueOnce({ ok: false, json: async () => ({ error: "That Kajabi contact has a customer record, tags or offers, so it isn't deleted." }) });
      vi.stubGlobal("fetch", fetchMock);
      vi.spyOn(window, "confirm").mockReturnValueOnce(true).mockReturnValueOnce(true);
      renderWithEmails();

      await userEvent.click(screen.getByRole("button", { name: "Make primary: old@example.com" }));
      await userEvent.click(await screen.findByRole("button", { name: "Delete the empty Kajabi contact and try again" }));

      expect(await screen.findByText(/so it isn't deleted/)).toBeInTheDocument();
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });

  it("deactivates and reactivates other emails", async () => {
    const fetchMock = okFetch();
    renderWithEmails();

    await userEvent.click(screen.getByRole("button", { name: "Deactivate old@example.com" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ emailAlias: { id: "ea-1", active: false } });

    await userEvent.click(screen.getByRole("button", { name: "Reactivate zoom@example.com" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ emailAlias: { id: "ea-2", active: true } });
  });

  it("links to the other member when the email is already theirs", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        json: async () => ({
          error: "Another member already has that email. If they're the same person, merge them instead.",
          conflictingMemberId: "member-2",
        }),
      })
    );
    renderWithEmails();

    await userEvent.type(screen.getByRole("textbox", { name: "Add another email" }), "taken@example.com");
    await userEvent.click(screen.getByRole("button", { name: "Add email" }));

    expect(await screen.findByText(/merge them instead/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View that member" })).toHaveAttribute("href", "/admin/members/member-2");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("reactivates an inactive pen name, and offers it only on inactive ones", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ aliases }) });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemberIdentityPanel
        memberId="member-1"
        name="Wren Bramblewood"
        displayName="Ivy Larkspur"
        hasKajabiId={true}
        email="ivy@example.com"
        emailAliases={[]}
        nameAliases={[
          { id: "alias-1", alias: "Ivy Larkspur", source: "admin", active: true },
          { id: "alias-2", alias: "Old Zoom Name", source: "zoom", active: false },
        ]}
      />
    );

    expect(screen.queryByRole("button", { name: "Reactivate pen name Ivy Larkspur" })).not.toBeInTheDocument();
    // An inactive name can't be picked as the default: its chip is disabled, and Reactivate is the way back.
    expect(screen.getByText("Old Zoom Name").closest("button")).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Reactivate pen name Old Zoom Name" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ nameAlias: { id: "alias-2", active: true } });
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });
});
