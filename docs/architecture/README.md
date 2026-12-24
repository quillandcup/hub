# Architecture

How the data and the code are put together.

<!-- START docs-index generated: run `pnpm docs:index` to update, don't edit by hand -->

- [Activity log vs. audit log](ACTIVITY_AND_AUDIT_LOG.md): Explains the activity log (`member_activities`) and the audit log (`audit_log`), and why they are two tables
- [Route handlers: inventory and who may call each](API_ROUTES.md): Every HTTP route handler under `src/app` (the API routes, the sign-in endpoints under `src/app/auth` and the two member download routes), with its path, the methods it answers and the credential its…
- [Billing reconciliation](BILLING_RECONCILIATION.md): Staff need to see where what Stripe billed disagrees with what the Hub expects, so they can fix Stripe or the Hub
- [Chat core and the Slack adapter](CHAT_MODULE.md): Describes how chat core is split from its Slack adapter behind a transport port, and what still has to move
- [Data Access Layer: Repository Catalog](DATA_ACCESS_LAYER.md): Catalog of every table or API that has a repository in `src/lib/data/`, with the rules specific to each
- [Email on the member timeline (Resend)](EMAIL_TIMELINE.md): What an email did after the Hub sent it (sent, delivered, opened, clicked, bounced, marked as spam, failed) shows on the member's timeline, next to their Slack activity and logins
- [Entity-Relationship Diagram — Hedgie Hub](ERD.md): Entity-relationship diagram of the Bronze, Local and Silver tables, with the foreign keys and processing links between them
- [The event log (design)](EVENT_LOG.md): Design for one low-level event log that consolidates the Hub's scattered behavioral logs, with its retention and erasure rules
- [Local Layer Tables](LOCAL_LAYER_TABLES.md): Catalog of the Local layer tables, the operational data this app owns and never reprocesses because they are the source of truth
- [Medallion Architecture - Hedgie Hub](MEDALLION_ARCHITECTURE.md): Explains the Medallion Architecture layers (Bronze raw imports, Local operational data, Silver canonical state) and how data flows between them
- [Member Matching Logic](MEMBER_MATCHING.md): Describes the priority rules that match Zoom attendees to members, all implemented in `src/lib/member-matching.ts`
- [Page blocks: the registry, and modules that contribute to it](PAGE_BLOCKS.md): Explains the page builder's block registry and how a module, such as events, contributes blocks to it
- [Permissions: what staff roles may do](PERMISSIONS.md): Access to the staff area is decided by permissions, not by "admin or not"
- [Revenue & Churn](REVENUE_INSIGHT.md): How `/admin/insights/revenue` counts what the membership brings in now, how membership moves month by month, and what members actually paid over time, and why it does not match Stripe's Billing analy…
- [Integration Sequence Diagrams](SEQUENCE_DIAGRAMS.md): How each external integration gets data into the Bronze layer and triggers Silver reprocessing
- [Sharing out of the Hub](SHARING.md): How a page lets a member send something to a social network or another app: one component, `src/components/ShareButtons.tsx`, with the network addresses in `src/lib/share-links.ts`
- [Zoom Accounts: more than one account, and which meetings are kept](ZOOM_ACCOUNTS.md): Explains how the Hub imports meetings from more than one Zoom account and which of them count as community business
- [Stacking layers (z-index)](Z_LAYERS.md): Lists the named z-index layers that every stacked element must use, and the stacking rules around them

<!-- END docs-index -->
