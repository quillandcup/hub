// @vitest-environment jsdom
/** A Supabase Auth email in the Demo gallery's mail window: the project's template with the placeholders filled, carrying the page's nonce. */
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import AuthEmailFrame from "@/app/(admin-bare)/admin/gallery/frame/[entry]/AuthEmailFrame";
import { EMAIL_FROM } from "@/lib/config";
import { AUTH_EMAIL_TEMPLATES, AUTH_EMAIL_VALUES } from "@/lib/gallery/auth-emails";

describe("the Supabase Auth email frame", () => {
  it("draws every template with its subject and sender, and the placeholders filled", () => {
    for (const t of AUTH_EMAIL_TEMPLATES) {
      const { unmount } = render(<AuthEmailFrame id={t.id} />);
      expect(screen.getByRole("group", { name: "1 of 1" })).toBeInTheDocument();
      expect(screen.getByRole("heading", { name: t.subject.replace("{{ .Token }}", AUTH_EMAIL_VALUES.Token) })).toBeInTheDocument();
      expect(screen.getByText(EMAIL_FROM)).toBeInTheDocument();
      const html = (screen.getByTitle("Email") as HTMLIFrameElement).getAttribute("srcdoc") ?? "";
      expect(html, t.id).not.toContain("{{");
      unmount();
    }
  });

  it("puts the page's nonce on the email's own style, as the page's policy allows nothing else, and adds none without one", () => {
    const withNonce = render(<AuthEmailFrame id="invite" nonce="n0nce" />);
    expect((screen.getByTitle("Email") as HTMLIFrameElement).getAttribute("srcdoc")).toContain('<style nonce="n0nce"');
    withNonce.unmount();
    render(<AuthEmailFrame id="invite" />);
    expect((screen.getByTitle("Email") as HTMLIFrameElement).getAttribute("srcdoc")).not.toContain("nonce=");
  });
});
