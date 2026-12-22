# 0004. Newsletter editor for non-technical writers

Status: proposed
Date: 2026-12-19

## Context

Our newsletters and broadcasts will be written by staff who are not technical. They need to make an attractive email without help from an engineer. Kajabi gives them an editor today; ADR 0003 sends all email through Resend, which has no compose screen for them. So the Hub needs an email editor of its own.

The editor is only for staff, so a vendor's branding inside it is acceptable. What matters is how easy it is to use, whether its output renders well in email clients, and the cost.

Options compared in September 2026 (prices from that comparison, not checked since):

| Option | Cost | How it edits | Fit |
| --- | --- | --- | --- |
| React Email visual editor | Free, open source | Type, and insert blocks with `/`, like a document | Same team as Resend; output is what Resend sends. Newest of the group. |
| `@parathantl/react-email-editor` | Free, MIT | Drag and drop blocks | Built on MJML. A small community package. |
| Maily | Free, open source | Document-like (Tiptap) | Polished writing feel. Smaller community. |
| GrapesJS with its newsletter preset | Free, MIT | Drag and drop blocks | Most mature and flexible. Most setup. |
| Unlayer | Free tier limits saved templates; real use was about $149 to $250 a month | Drag and drop blocks | Most polished; it is what many newsletter tools license. Costs more than beehiiv. |
| beehiiv (Scale plan) instead of building | About $500 a year | Its own editor | Gives up our single event stream and Resend for the newsletter (ADR 0003). |

## Decision

Proposed: we try the React Email visual editor first, with the people who will write the newsletter composing a real issue in it. If inserting blocks with `/` doesn't suit them, we try `@parathantl/react-email-editor` for drag and drop, then GrapesJS. We buy Unlayer or move the newsletter to beehiiv only if none of the free editors works for them.

## Consequences

- No new cost if a free editor works.
- We build the compose screen around the editor: saved drafts, preview, test send, who may send and who may only draft, and choosing a list.
- The writers' trial decides it, not this comparison. Record the outcome by changing this ADR's Status, or in a new ADR if the choice changes.
