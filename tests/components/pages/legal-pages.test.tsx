// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
import { MEMBER_IDENTITY, MEMBER_USER, renderServerPage, resetServerPageMocks, signInAs } from "@/tests/helpers/server-page";
import { KAJABI_CARDS_URL, KAJABI_LOGIN_URL, ROOT_HOST, SUPPORT_EMAIL } from "@/lib/config";
import { TERMS_SECTIONS } from "@/content/terms";
import { CODE_OF_CONDUCT_SECTIONS } from "@/content/code-of-conduct";
import { plainText } from "@/lib/trust-text";

vi.mock("next/navigation", () => import("@/tests/helpers/server-page").then((m) => m.nextNavigationModule));
vi.mock("@/lib/auth", () => import("@/tests/helpers/server-page").then((m) => m.authModule));
vi.mock("@/lib/sudo", () => import("@/tests/helpers/server-page").then((m) => m.sudoModule));

import TermsPage, { TERMS_EFFECTIVE } from "@/app/terms/page";
import CodeOfConductPage, { CODE_OF_CONDUCT_EFFECTIVE } from "@/app/code-of-conduct/page";

describe("/terms", () => {
  beforeEach(() => resetServerPageMocks());

  it("is public: an anonymous visitor reads it, with the owner's effective date and a sign-in link", async () => {
    signInAs(null);
    await renderServerPage(TermsPage, {});
    expect(screen.getByRole("heading", { level: 1, name: "Terms & Conditions" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in to the Hub" })).toHaveAttribute("href", "/login");
    expect(TERMS_EFFECTIVE).toBe("2025-03-04");
    expect(screen.getByText(TERMS_EFFECTIVE)).toHaveAttribute("datetime", TERMS_EFFECTIVE);
  });

  it("gives a signed-in member a way back to the Hub", async () => {
    signInAs(MEMBER_USER, MEMBER_IDENTITY);
    await renderServerPage(TermsPage, {});
    expect(screen.getByRole("link", { name: "Back to the Hub" })).toHaveAttribute("href", "/dashboard");
  });

  it("has every section as a heading, a table of contents, and the lists", async () => {
    signInAs(null);
    await renderServerPage(TermsPage, {});
    const titles = TERMS_SECTIONS.flatMap((s) => (s.title ? [s.title] : []));
    expect(titles).toEqual(expect.arrayContaining(["Fees", "Cookies", "License", "Hyperlinking to our Content", "iFrames", "Content Liability", "Your Privacy", "Disclaimer"]));
    for (const title of titles) expect(screen.getByRole("heading", { level: 2, name: title })).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "On this page" });
    expect(within(nav).getByRole("link", { name: "Fees" })).toHaveAttribute("href", "#fees");
    expect(screen.getByText("Republish material from Quill & Cup").closest("ul")).not.toBeNull();
  });

  it("takes the addresses from the config, links the privacy policy, and keeps no leftover template name", async () => {
    signInAs(null);
    const { container } = await renderServerPage(TermsPage, {});
    for (const link of screen.getAllByRole("link", { name: KAJABI_LOGIN_URL })) expect(link).toHaveAttribute("href", KAJABI_LOGIN_URL);
    expect(container.textContent).not.toContain("/settings/account");
    expect(screen.getByRole("link", { name: SUPPORT_EMAIL })).toHaveAttribute("href", `mailto:${SUPPORT_EMAIL}`);
    for (const link of screen.getAllByRole("link", { name: "Privacy Policy" })) expect(link).toHaveAttribute("href", "/privacy");
    expect(container.textContent).not.toContain("Crazy Egg");
  });

  it("links the instruction to update billing information to the courses site's card page, and nothing else does", async () => {
    signInAs(null);
    const { container } = await renderServerPage(TermsPage, {});
    const cards = screen.getAllByRole("link", { name: "update all billing information" });
    expect(cards).toHaveLength(1);
    expect(cards[0]).toHaveAttribute("href", KAJABI_CARDS_URL);
    expect(KAJABI_CARDS_URL.startsWith(KAJABI_LOGIN_URL.replace(/\/login$/, ""))).toBe(true);
    expect(cards[0].closest("p")?.textContent).toContain("You must promptly update all billing information (such as billing address, card number and expiration date) to keep your account current");
    expect(container.querySelectorAll(`a[href="${KAJABI_CARDS_URL}"]`)).toHaveLength(1);
  });

  it("is governed by Tennessee law, covers the root host and its subdomains, and names no Dutch law", async () => {
    signInAs(null);
    const { container } = await renderServerPage(TermsPage, {});
    expect(container.textContent).toContain("prevailing law of the State of Tennessee, United States.");
    expect(container.textContent).toContain(`located at ${ROOT_HOST} and its subdomains.`);
    expect(container.textContent).not.toMatch(/Netherlands|Dutch/);
  });

  it("names no person or internal address in its text", () => {
    const all = TERMS_SECTIONS.flatMap((s) => s.blocks.flatMap((b) => (b.kind === "p" ? [plainText(b.text)] : b.kind === "list" ? b.items.map(plainText) : [b.text]))).join("\n");
    expect(all).not.toMatch(/Crazy Egg/);
    expect((all.match(/[\w.+-]+@[\w-]+\.[a-z]+/g) ?? [])).toEqual([SUPPORT_EMAIL]);
  });
});

describe("/code-of-conduct", () => {
  beforeEach(() => resetServerPageMocks());

  it("is public and shows the rules as a numbered list with the owner's effective date", async () => {
    signInAs(null);
    await renderServerPage(CodeOfConductPage, {});
    expect(screen.getByRole("heading", { level: 1, name: "Code of Conduct" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in to the Hub" })).toHaveAttribute("href", "/login");
    expect(CODE_OF_CONDUCT_EFFECTIVE).toBe("2022-11-05");
    expect(screen.getByText(CODE_OF_CONDUCT_EFFECTIVE)).toHaveAttribute("datetime", CODE_OF_CONDUCT_EFFECTIVE);
    const list = screen.getAllByRole("listitem")[0].closest("ol");
    expect(list).not.toBeNull();
    expect(within(list as HTMLElement).getAllByRole("listitem")).toHaveLength(4);
  });

  it("gives a signed-in member a way back to the Hub", async () => {
    signInAs(MEMBER_USER, MEMBER_IDENTITY);
    await renderServerPage(CodeOfConductPage, {});
    expect(screen.getByRole("link", { name: "Back to the Hub" })).toHaveAttribute("href", "/dashboard");
  });

  it("names no staff member and no chat channel", () => {
    const text = CODE_OF_CONDUCT_SECTIONS.flatMap((s) => s.blocks.flatMap((b) => (b.kind === "list" ? b.items.map(plainText) : [])));
    expect(text.join(" ")).toContain("share this information with the Quill & Cup team privately");
    expect(text.join(" ")).toContain("Sharing overall wins in the community chat is highly encouraged");
    expect(text.join(" ")).not.toContain("#");
  });
});
