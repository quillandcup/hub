// @vitest-environment jsdom
import { createRef, type MutableRefObject } from "react";
import type { Editor } from "@tiptap/core";
import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import BroadcastEditor, { whenInEditor, type BroadcastEditorHandle } from "@/components/email-editor/BroadcastEditor";
import { starterContent } from "@/components/email-editor/extensions";

/** Renders the real editor and waits until its handle is ready. */
async function open(initialContent: Parameters<typeof BroadcastEditor>[0]["initialContent"], onChange = vi.fn()) {
  const handleRef: MutableRefObject<BroadcastEditorHandle | null> = createRef<BroadcastEditorHandle>() as MutableRefObject<BroadcastEditorHandle | null>;
  const view = render(<BroadcastEditor initialContent={initialContent} onChange={onChange} handleRef={handleRef} />);
  await waitFor(() => expect(view.container.querySelector("[contenteditable=true]")).not.toBeNull());
  await waitFor(() => expect(handleRef.current).not.toBeNull());
  return { handle: () => handleRef.current!, view };
}

describe("the broadcast editor", () => {
  it("renders the starter content as email HTML with the preview text and plain text, unformatted", async () => {
    const { handle } = await open(starterContent("https://example.com/come-back"));
    const result = await handle().render({ preheader: "A line for the inbox list" });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.html).toContain("Write your headline here");
    expect(result.html).toContain("A line for the inbox list");
    expect(result.html).toContain("https://example.com/come-back");
    expect(result.html).not.toMatch(/\n\s{4,}</);
    expect(result.text.toLowerCase()).toContain("write your headline here");
    expect(result.json).toMatchObject({ type: "doc" });
  });

  it("opens a saved document and gives it back", async () => {
    const saved = { type: "doc", content: [{ type: "container", content: [{ type: "paragraph", content: [{ type: "text", text: "Saved words" }] }] }] };
    const { handle } = await open(saved);
    const result = await handle().render({ preheader: "" });
    expect(result.ok && result.html).toContain("Saved words");
    expect(result.ok && result.json).toMatchObject({ type: "doc" });
  });

  it("refuses to render an email with nothing written", async () => {
    const { handle } = await open("");
    expect(await handle().render({ preheader: "" })).toEqual({ ok: false, error: "Write something in the email first." });
  });

  it("refuses a picture that has no description, and says how many", async () => {
    const image = (alt: string) => ({ type: "image", attrs: { src: "https://example.com/a.png", alt } });
    const { handle } = await open({ type: "doc", content: [{ type: "container", content: [{ type: "paragraph", content: [{ type: "text", text: "Hi" }] }, image(""), image("")] }] });
    const result = await handle().render({ preheader: "" });
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("each of the 2 pictures") });
  });

  describe("telling the page that the words changed", () => {
    it("calls onChange when the document changes, and not for a transaction that changes nothing (a focus, a menu opening)", async () => {
      const onChange = vi.fn();
      const { view } = await open("<p>Hello</p>", onChange);
      const dom = view.container.querySelector("[contenteditable=true]") as HTMLElement & { editor: Editor };
      onChange.mockClear();
      dom.editor.view.dispatch(dom.editor.state.tr.setMeta("somePlugin", true));
      expect(onChange).not.toHaveBeenCalled();
      dom.editor.commands.insertContent("more");
      expect(onChange).toHaveBeenCalledTimes(1);
    });
  });

  describe("what a layout needs from the editor", () => {
    const withSample = (alt = "A picture that shows the news") => ({
      type: "doc",
      content: [{ type: "container", content: [{ type: "paragraph", content: [{ type: "text", text: "Hi" }] }, { type: "image", attrs: { src: "https://hub.example.com/email-layouts/sample-picture.png", alt } }] }],
    });

    it("refuses to render a layout's sample picture for a preview, a test or a send, and tells how to replace it", async () => {
      const { handle } = await open(withSample());
      const result = await handle().render({ preheader: "" });
      expect(result).toMatchObject({ ok: false, error: expect.stringContaining("Replace the sample picture with your own") });
    });

    it("lets a draft that still holds the sample picture be saved", async () => {
      const { handle } = await open(withSample());
      const result = await handle().render({ preheader: "", allowSamplePictures: true });
      expect(result.ok).toBe(true);
    });

    it("gives the document as it stands, and says whether anything is written", async () => {
      const { handle } = await open(withSample(""));
      // The document is handed over as it is: a picture with no description does not stop it being saved as a layout.
      expect(handle().content()).toMatchObject({ type: "doc" });
      expect(JSON.stringify(handle().content())).toContain("sample-picture.png");
      expect(handle().isEmpty()).toBe(false);
    });

    it("is empty before anything is written", async () => {
      const { handle } = await open("");
      expect(handle().isEmpty()).toBe(true);
    });
  });

  describe("adding a picture with the slash menu", () => {
    const choose = async () => {
      const user = userEvent.setup();
      const opened = await open("<p></p>");
      const surface = opened.view.container.querySelector("[contenteditable=true]") as HTMLElement;
      await user.click(surface);
      await user.keyboard("/Image");
      await user.keyboard("{Enter}");
      return { user, ...opened, form: await screen.findByRole("dialog", { name: "Insert image" }) };
    };

    it("asks for the picture and what it shows, and wants both", async () => {
      const { user } = await choose();
      await user.click(screen.getByRole("button", { name: "Insert image" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Choose a picture.");

      await user.upload(screen.getByLabelText(/Picture \(JPEG/), new File(["x"], "tea.png", { type: "image/png" }));
      await user.click(screen.getByRole("button", { name: "Insert image" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Say what the picture shows.");
    });

    it("uploads the picture to the public bucket and puts it in the email with its description", async () => {
      const fetchMock = vi.fn(async () => Response.json({ url: "https://storage.example.com/broadcast-images/abc.png" }));
      vi.stubGlobal("fetch", fetchMock);
      const { user, handle } = await choose();
      await user.upload(screen.getByLabelText(/Picture \(JPEG/), new File(["x"], "tea.png", { type: "image/png" }));
      await user.type(screen.getByLabelText(/What the picture shows/), "A cup of tea");
      await user.click(screen.getByRole("button", { name: "Insert image" }));

      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Insert image" })).not.toBeInTheDocument());
      expect(fetchMock).toHaveBeenCalledWith("/api/admin/email/images", expect.objectContaining({ method: "POST" }));
      const result = await handle().render({ preheader: "" });
      expect(result.ok && result.html).toContain("https://storage.example.com/broadcast-images/abc.png");
      expect(result.ok && result.html).toContain('alt="A cup of tea"');
      vi.unstubAllGlobals();
    });

    it("shows why the upload failed and keeps the form open", async () => {
      vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "Use a JPEG, PNG or GIF picture" }, { status: 400 })));
      const { user } = await choose();
      await user.upload(screen.getByLabelText(/Picture \(JPEG/), new File(["x"], "tea.png", { type: "image/png" }));
      await user.type(screen.getByLabelText(/What the picture shows/), "A cup of tea");
      await user.click(screen.getByRole("button", { name: "Insert image" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Use a JPEG, PNG or GIF picture");
      await user.click(screen.getByRole("button", { name: "Cancel" }));
      expect(screen.queryByRole("dialog", { name: "Insert image" })).not.toBeInTheDocument();
      vi.unstubAllGlobals();
    });
  });

  describe("the bubble menus", () => {
    it("show nothing when the editor opens, even with the cursor inside the starter's button", async () => {
      const { view } = await open(starterContent("https://example.com/come-back"));
      expect(view.container.querySelector("[data-re-btn-bm-toolbar]")).toBeNull();
      expect(document.body.querySelector("[data-re-link-bm-item]")).toBeNull();
    });

    it("whenInEditor passes the trigger only while the editor has focus", () => {
      const inner = vi.fn(() => true);
      const params = (hasFocus: boolean) => ({ view: { hasFocus: () => hasFocus } }) as unknown as Parameters<ReturnType<typeof whenInEditor>>[0];
      expect(whenInEditor(inner)(params(false))).toBe(false);
      expect(inner).not.toHaveBeenCalled();
      expect(whenInEditor(inner)(params(true))).toBe(true);
    });

    it("whenInEditor keeps the menu open while focus is inside it (typing a link address)", () => {
      const menu = document.createElement("div");
      menu.setAttribute("data-re-bubble-menu", "");
      const input = document.createElement("input");
      menu.appendChild(input);
      document.body.appendChild(menu);
      input.focus();
      const params = { view: { hasFocus: () => false } } as unknown as Parameters<ReturnType<typeof whenInEditor>>[0];
      expect(whenInEditor(() => true)(params)).toBe(true);
      expect(whenInEditor(() => false)(params)).toBe(false);
      menu.remove();
    });
  });
});
