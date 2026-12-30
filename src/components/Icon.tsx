import { AlignCenter, AlignLeft, AlignRight, ArrowUpDown, Ban, Bold, Braces, Check, ChevronDown, ChevronLeft, ChevronRight, Code, Columns2, Copy, Download, Equal, EllipsisVertical, Eye, ExternalLink, Folder, Globe, GripVertical, History, House, Italic, List, ListOrdered, MousePointerClick, Quote, Redo2, RemoveFormatting, SlidersHorizontal, StretchHorizontal, Strikethrough, Type, Underline, Undo2, Image as ImageIcon, LayoutTemplate, Link, ListChecks, ListTree, Lock, Minus, MessageSquare, PanelLeft, PanelsTopLeft, Pencil, Plus, RotateCcw, Save, Send, SeparatorHorizontal, Settings2, Share2, TextCursorInput, Trash2, Video, X, type LucideIcon } from "lucide-react";

/**
 * THE icon set: one name per meaning, drawn by `lucide-react`. Every admin list, builder and editor uses the same icon for
 * the same action, so a page asks for `<Icon name="edit" />` and never imports from `lucide-react` itself or pastes an
 * inline `<svg>` (`tests/lib/icons.test.ts` fails on both; rule: `.claude/rules/icons.md`). Names say what the icon MEANS
 * (edit, reset, delete), not what it looks like, so changing the picture for a meaning is one line here.
 *
 * - Need a meaning that isn't listed? Add it here, with the lucide icon that says it (https://lucide.dev/icons).
 * - Decorative: it is hidden from assistive tech, so an icon-only control carries its own `aria-label`.
 * - Size comes from `className` (default 16px); color is the text color.
 */
export const ICONS = {
  folder: Folder,
  /** Show or hide a side panel (a list or tree beside the main area). */
  sidebar: PanelLeft,
  video: Video,
  edit: Pencil,
  rename: TextCursorInput,
  copy: Copy,
  link: Link,
  comment: MessageSquare,
  eye: Eye,
  trash: Trash2,
  plus: Plus,
  chevron: ChevronDown,
  /** Back to the one before, in a row that scrolls sideways (a carousel's Previous button). Not `undo`. */
  previous: ChevronLeft,
  /** On to the next one, in a row that scrolls sideways (a carousel's Next button). */
  next: ChevronRight,
  grip: Equal,
  dots: GripVertical,
  /** The overflow menu button: more actions for this row. */
  more: EllipsisVertical,
  /** Move this item up or down in its list: the "Move to position" menu for people who do not drag. */
  reorder: ArrowUpDown,
  /** Throw the draft away and start over from what is published. Not `undo`: that one steps back one edit. */
  reset: RotateCcw,
  /** Visible to others (members or the public): the globe. The writing visibility toggles use 🌐 for the same meaning. */
  publish: Globe,
  /** Back to only you or staff (a draft, private): the lock, as 🔒 on the writing visibility toggles and "Only you can see this". */
  unpublish: Lock,
  /** Visible inside the community only (signed-in members): between the lock (only me) and the globe (everyone). */
  community: House,
  /** Earlier versions of something. */
  history: History,
  /** A saved page layout to start new pages from (the page builder's templates). */
  template: LayoutTemplate,
  /** A starting layout for an email (the built-in ones and the ones staff saved): a page with a header and columns. Not `template`, which is the page builder's. */
  layout: PanelsTopLeft,
  /** Save over what is already kept: a new version of a template. Not `reset` (throws the draft away) or `history`. */
  save: Save,
  /** The settings of a thing itself (title, address, search text), as opposed to its content. */
  details: Settings2,
  /** Opens the live thing in another tab. */
  external: ExternalLink,
  /** Close a panel or dismiss something. */
  close: X,
  /** The page editor's outline: the page, its sections and the blocks inside them, one level at a time. */
  outline: ListTree,
  /** A lesson that is a quiz. */
  quiz: ListChecks,
  /** A role holds this permission (the Roles page). Always paired with text for screen readers. */
  granted: Check,
  /** A role does not hold this permission. */
  notGranted: Minus,
  /** Kept from a role on purpose, though it otherwise mirrors another (the assistant's withheld permission). */
  withheld: Ban,
  /** The line where a device's first screen ends in the page editor's preview. */
  fold: SeparatorHorizontal,
  /** Add a placeholder to a text: something that fills itself in when the text is shown (the year, later a name). */
  placeholder: Braces,
  /** Send this to other people, outside the Hub: the device's own share sheet. Not `link` (copy an address) or `external` (open in a tab). */
  share: Share2,
  /** Save a file or picture to the device. */
  download: Download,
  /** A picture placed in a document or an email. */
  image: ImageIcon,
  /** Send an email to its recipients (broadcasts). Not `share` (the device's share sheet). */
  send: Send,
  /** Email editor toolbar: step back or forward one edit (not `reset`, which throws a draft away). */
  undo: Undo2,
  redo: Redo2,
  bold: Bold,
  italic: Italic,
  underline: Underline,
  strike: Strikethrough,
  bulletList: List,
  numberedList: ListOrdered,
  quote: Quote,
  /** Code block in the email editor. */
  code: Code,
  alignLeft: AlignLeft,
  alignCenter: AlignCenter,
  alignRight: AlignRight,
  /** Remove the formatting from the selected text. */
  clearFormatting: RemoveFormatting,
  /** A call-to-action button placed in an email. */
  button: MousePointerClick,
  /** A horizontal line between parts of an email. */
  divider: StretchHorizontal,
  /** Layout blocks of an email: sections and columns. */
  columns: Columns2,
  /** The style of the selected text (paragraph, heading). */
  textStyle: Type,
  /** The side panel of colors, sizes and spacing for the selected block. */
  styles: SlidersHorizontal,
} satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof ICONS;

export default function Icon({ name, className = "h-4 w-4" }: { name: IconName; className?: string }) {
  const Glyph = ICONS[name];
  return <Glyph aria-hidden="true" className={className} strokeWidth={1.75} />;
}
