// @vitest-environment jsdom
import { createRef, type MutableRefObject } from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { defaultSlashCommands } from "@react-email/editor/ui";
import BroadcastEditor, { type BroadcastEditorHandle } from "@/components/email-editor/BroadcastEditor";
import { NodeControls } from "@/components/email-editor/InspectorPanel";
import { IMAGE_BLOCK, broadcastSlashItems, normalizeLinkAddress } from "@/components/email-editor/BroadcastToolbar";

async function open(initialContent: Parameters<typeof BroadcastEditor>[0]["initialContent"]) {
  const handleRef: MutableRefObject<BroadcastEditorHandle | null> = createRef<BroadcastEditorHandle>() as MutableRefObject<BroadcastEditorHandle | null>;
  const view = render(<BroadcastEditor initialContent={initialContent} onChange={() => {}} handleRef={handleRef} />);
  await waitFor(() => expect(view.container.querySelector("[contenteditable=true]")).not.toBeNull());
  await waitFor(() => expect(handleRef.current).not.toBeNull());
  const surface = view.container.querySelector("[contenteditable=true]") as HTMLElement;
  const html = async () => {
    const result = await handleRef.current!.render({ preheader: "" });
    if (!result.ok) throw new Error(result.error);
    return result.html;
  };
  return { view, surface, html, toolbar: screen.getByRole("toolbar", { name: "Email formatting" }) };
}

/** Puts the cursor in the editor and selects everything in it. */
async function selectAll(user: ReturnType<typeof userEvent.setup>, surface: HTMLElement) {
  await user.click(surface);
  await user.keyboard("{Control>}a{/Control}");
}

describe("the toolbar above the email", () => {
  it("opens on an empty email without errors, with undo and redo off and the formatting controls in place", async () => {
    const { toolbar } = await open("");
    expect(within(toolbar).getByRole("button", { name: "Undo" })).toBeDisabled();
    expect(within(toolbar).getByRole("button", { name: "Redo" })).toBeDisabled();
    for (const name of ["Bold", "Italic", "Underline", "Strikethrough", "Bullet list", "Numbered list", "Quote", "Align left", "Align center", "Align right", "Clear formatting", "Add button", "Add image", "Add divider"]) {
      expect(within(toolbar).getByRole("button", { name })).toBeInTheDocument();
    }
    expect(within(toolbar).getByRole("combobox", { name: "Text style" })).toHaveValue("Text");
    expect(within(toolbar).getByRole("button", { name: /Add link/ })).toBeDisabled();
  });

  it("has a visible control for every command of the slash menu, so nothing is reachable only by typing a slash", async () => {
    const { toolbar } = await open("<p>Hi</p>");
    const titles = broadcastSlashItems(() => {}).map((item) => item.title);
    expect(titles).toEqual(expect.arrayContaining([...defaultSlashCommands.map((item) => item.title), IMAGE_BLOCK]));
    for (const title of titles) {
      expect(toolbar.querySelector(`[data-block="${title}"]`), `no toolbar control for the slash command "${title}"`).not.toBeNull();
    }
  });

  it("every control that has no visible text has a name for screen readers", async () => {
    const { toolbar } = await open("");
    for (const button of within(toolbar).getAllByRole("button")) expect(button).toHaveAccessibleName();
  });

  it("makes selected text bold, shows the pressed state, and the email carries it", async () => {
    const user = userEvent.setup();
    const { toolbar, surface, html } = await open("<p>Hello there</p>");
    await selectAll(user, surface);
    const bold = within(toolbar).getByRole("button", { name: "Bold" });
    expect(bold).toHaveAttribute("aria-pressed", "false");
    await user.click(bold);
    await waitFor(() => expect(bold).toHaveAttribute("aria-pressed", "true"));
    expect(await html()).toMatch(/<strong>Hello there<\/strong>/);
    await user.click(bold);
    await waitFor(() => expect(bold).toHaveAttribute("aria-pressed", "false"));
  });

  it("turns a paragraph into a title, a bullet list and a centred paragraph", async () => {
    const user = userEvent.setup();
    const { toolbar, surface, html } = await open("<p>Hello there</p>");
    await user.click(surface);

    await user.selectOptions(within(toolbar).getByRole("combobox", { name: "Text style" }), "Title");
    await waitFor(() => expect(within(toolbar).getByRole("combobox", { name: "Text style" })).toHaveValue("Title"));
    expect(await html()).toContain("<h1");

    await user.selectOptions(within(toolbar).getByRole("combobox", { name: "Text style" }), "Text");
    await user.click(within(toolbar).getByRole("button", { name: "Bullet list" }));
    await waitFor(() => expect(within(toolbar).getByRole("button", { name: "Bullet list" })).toHaveAttribute("aria-pressed", "true"));
    expect(await html()).toContain("<ul");

    await user.click(within(toolbar).getByRole("button", { name: "Bullet list" }));
    await user.click(within(toolbar).getByRole("button", { name: "Align center" }));
    await waitFor(() => expect(within(toolbar).getByRole("button", { name: "Align center" })).toHaveAttribute("aria-pressed", "true"));
    expect(await html()).toContain("text-align:center");
  });

  it("inserts a button and a divider from the toolbar, as the slash menu does", async () => {
    const user = userEvent.setup();
    const { toolbar, surface, html } = await open("<p>Hello</p>");
    await user.click(surface);
    await user.click(within(toolbar).getByRole("button", { name: "Add divider" }));
    await user.click(within(toolbar).getByRole("button", { name: "Add button" }));
    const out = await html();
    expect(out).toContain("<hr");
    expect(out).toMatch(/<a [^>]*href/);
  });

  it("adds columns and a section from the Layout menu", async () => {
    const user = userEvent.setup();
    const { toolbar, surface, html } = await open("<p>Hello</p>");
    await user.click(surface);
    await user.selectOptions(within(toolbar).getByRole("combobox", { name: "Add a section or columns" }), "3 columns");
    expect((await html()).match(/__react-email-column/g)).toHaveLength(3);
  });

  it("asks what a picture shows when Image is pressed", async () => {
    const user = userEvent.setup();
    const { toolbar, surface } = await open("<p>Hello</p>");
    await user.click(surface);
    await user.click(within(toolbar).getByRole("button", { name: "Add image" }));
    expect(await screen.findByRole("dialog", { name: "Insert image" })).toBeInTheDocument();
  });

  it("adds a link to the selected text, refusing addresses that are not web or mail links", async () => {
    const user = userEvent.setup();
    const { toolbar, surface, html } = await open("<p>Read more</p>");
    await selectAll(user, surface);
    const linkButton = within(toolbar).getByRole("button", { name: /link/i });
    await waitFor(() => expect(linkButton).toBeEnabled());
    await user.click(linkButton);

    const form = screen.getByRole("form", { name: "Link address" });
    await user.type(within(form).getByLabelText("Link to"), "javascript:alert(1)");
    await user.click(within(form).getByRole("button", { name: "Apply link" }));
    expect(within(form).getByRole("alert")).toHaveTextContent("web address");

    await user.clear(within(form).getByLabelText("Link to"));
    await user.type(within(form).getByLabelText("Link to"), "example.com/more");
    await user.click(within(form).getByRole("button", { name: "Apply link" }));
    expect(await html()).toContain('href="https://example.com/more"');
  });

  it("can cancel the link form, remove an existing link, and redo what was undone", async () => {
    const user = userEvent.setup();
    const { toolbar, surface, html } = await open('<p><a href="https://example.com/old">Read more</a></p>');
    await selectAll(user, surface);
    await user.click(within(toolbar).getByRole("button", { name: "Edit link" }));
    const form = screen.getByRole("form", { name: "Link address" });
    expect(within(form).getByLabelText("Link to")).toHaveValue("https://example.com/old");
    await user.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("form", { name: "Link address" })).not.toBeInTheDocument();

    await user.click(within(toolbar).getByRole("button", { name: "Edit link" }));
    await user.click(screen.getByRole("button", { name: "Remove link" }));
    await waitFor(async () => expect(await html()).not.toContain("example.com/old"));

    await user.click(within(toolbar).getByRole("button", { name: "Undo" }));
    await waitFor(async () => expect(await html()).toContain("example.com/old"));
    await user.click(within(toolbar).getByRole("button", { name: "Redo" }));
    await waitFor(async () => expect(await html()).not.toContain("example.com/old"));
  });

  it("clears the formatting of the selected text", async () => {
    const user = userEvent.setup();
    const { toolbar, surface, html } = await open("<p><strong>Loud words</strong></p>");
    await selectAll(user, surface);
    await user.click(within(toolbar).getByRole("button", { name: "Clear formatting" }));
    await waitFor(async () => expect(await html()).not.toContain("<strong>"));
  });

  it("steps back one edit with undo", async () => {
    const user = userEvent.setup();
    const { toolbar, surface, html } = await open("<p>Hello</p>");
    await selectAll(user, surface);
    await user.click(within(toolbar).getByRole("button", { name: "Italic" }));
    expect(await html()).toContain("<em>");
    await user.click(within(toolbar).getByRole("button", { name: "Undo" }));
    await waitFor(async () => expect(await html()).not.toContain("<em>"));
  });
});

describe("normalizeLinkAddress", () => {
  it("keeps web and mail links, adds https to a bare domain, and refuses everything else", () => {
    expect(normalizeLinkAddress(" https://example.com/a ")).toBe("https://example.com/a");
    expect(normalizeLinkAddress("mailto:hi@example.com")).toBe("mailto:hi@example.com");
    expect(normalizeLinkAddress("example.com/a")).toBe("https://example.com/a");
    expect(normalizeLinkAddress("javascript:alert(1)")).toBeNull();
    expect(normalizeLinkAddress("data:text/html,x")).toBeNull();
    expect(normalizeLinkAddress("not a link")).toBeNull();
    expect(normalizeLinkAddress("")).toBeNull();
  });
});

describe("the side panel for colors and spacing", () => {
  it("is on the page, collapsible on a phone, and sets the email's color into the sent email", async () => {
    const user = userEvent.setup();
    const { view, html } = await open("<p>Hello</p>");
    const toggle = screen.getByRole("button", { name: "Colors and spacing" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(view.container.querySelector("aside")).not.toBeNull();

    // With nothing focused the panel shows the whole email's colors.
    const color = await screen.findByLabelText("Email color");
    fireEvent.change(color, { target: { value: "#fdf2f8" } });
    await waitFor(async () => expect(await html()).toContain("background-color:#fdf2f8"));

    fireEvent.change(screen.getByLabelText("Background around the email"), { target: { value: "#0f172a" } });
    await waitFor(async () => expect(await html()).toContain("background-color:#0f172a"));
    await user.click(screen.getByRole("button", { name: "Hide colors and spacing" }));
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });
});

describe("which controls each block gets in the side panel", () => {
  const context = (nodeType: string) =>
    ({
      nodeType,
      nodePos: 0,
      getStyle: () => undefined,
      setStyle: () => {},
      batchSetStyle: () => {},
      getAttr: () => undefined,
      setAttr: () => {},
      themeDefaults: {},
      presetColors: [],
    }) as unknown as Parameters<typeof NodeControls>[0];
  const sectionsOf = (nodeType: string) => {
    const { container, unmount } = render(<NodeControls {...context(nodeType)} />);
    const titles = [...container.querySelectorAll("[data-re-inspector-section-toggle]")].map((el) => el.textContent);
    unmount();
    return titles;
  };

  it("keeps padding, border and size off paragraphs and headings, which Outlook would drop", () => {
    for (const type of ["paragraph", "heading", "blockquote"]) {
      expect(sectionsOf(type)).toEqual(["Typography", "Background"]);
    }
  });

  it("gives buttons, sections and columns spacing and borders, and images a size", () => {
    expect(sectionsOf("button")).toEqual(["Typography", "Size", "Spacing", "Border", "Background"]);
    expect(sectionsOf("section")).toEqual(["Background", "Spacing", "Border"]);
    expect(sectionsOf("twoColumns")).toEqual(["Column spacing", "Typography", "Spacing", "Background"]);
    expect(sectionsOf("image")).toEqual(expect.arrayContaining(["Size", "Spacing"]));
  });
});
