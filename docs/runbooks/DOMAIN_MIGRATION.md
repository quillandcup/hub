# Moving quillandcup.com from Kajabi to the Hub

> **Status:** living. **Last reviewed:** 2026-12-24. Review: yearly. Kept up to date with the code; if it is wrong, fix it. Delete it once Kajabi is retired and the "End state" section is done.

Step-by-step checklist for moving quillandcup.com from Kajabi to the Hub while courses stay on a Kajabi subdomain. A checklist to follow by hand. Target: **move DNS to Cloudflare Dec 25 to 27, cut over Dec 28 to 30, 2026**, while holiday traffic is low (the first plan, Dec 3 to 5, did not happen; avoid Dec 31 and Jan 1). Where this says "verify in your dashboard", nobody has checked that screen while writing this page, so trust what the screen says over this page.

<!-- START doctoc generated TOC please keep comment here to allow auto update -->
<!-- DON'T EDIT THIS SECTION, INSTEAD RE-RUN doctoc TO UPDATE -->

- [The plan in one picture](#the-plan-in-one-picture)
- [Why DNS has to move first](#why-dns-has-to-move-first)
- [Part 1. Prep](#part-1-prep)
  - [1.1 Save the "before" picture](#11-save-the-before-picture)
  - [1.2 Decide and prepare](#12-decide-and-prepare)
  - [1.3 Member heads-up (draft)](#13-member-heads-up-draft)
- [Part 2. Email safety](#part-2-email-safety)
- [Part 3. Move DNS to Cloudflare](#part-3-move-dns-to-cloudflare)
- [Part 4. Code and readiness (before the cutover)](#part-4-code-and-readiness-before-the-cutover)
  - [Ready check (do the day before; all must be true)](#ready-check-do-the-day-before-all-must-be-true)
- [Part 5. The cutover](#part-5-the-cutover)
- [Part 6. Sign-in, cookies, payments](#part-6-sign-in-cookies-payments)
- [Part 7. Verify right after the cutover](#part-7-verify-right-after-the-cutover)
- [Part 8. Rollback and the alternative](#part-8-rollback-and-the-alternative)
- [Part 9. After launch (first weeks)](#part-9-after-launch-first-weeks)
- [End state: retiring Kajabi pages one at a time](#end-state-retiring-kajabi-pages-one-at-a-time)

<!-- END doctoc generated TOC please keep comment here to allow auto update -->

## The plan in one picture

| Address | Today | After |
|---|---|---|
| `quillandcup.com` (the root) | Kajabi | The Hub: homepage, public writer profiles, landing pages. Every other path redirects (temporary, 307) to the same path on `courses.quillandcup.com`. |
| `www.quillandcup.com` | Kajabi | Redirects (307) to the root. |
| `courses.quillandcup.com` | not used | Kajabi: courses, checkout, its own member login. |
| `hub.quillandcup.com` | the Hub | The Hub, unchanged: the signed-in app, Slack, calendar, auth emails. |

`/login` on the root goes to `hub.quillandcup.com/login`, which has a "Still on Kajabi? Sign in there" link (members on hiatus can only use Kajabi, for billing).

The code is already merged and switched off; one draft pull request (#2189) turns it on during the cutover (Parts 4 and 5).

## Why DNS has to move first

The name servers for `quillandcup.com` are **Kajabi's** (`jermaine.ns.cloudflare.com` and `joyce.ns.cloudflare.com`, seen in the Squarespace "custom nameservers" notice). The records you see in Squarespace's DNS page are not active; the live ones are on Kajabi's "DNS Settings" page, which only offers "Custom Record". Kajabi's help article ("Connect a custom domain") confirms it: a root domain can only be connected to Kajabi through Kajabi's name servers, Kajabi redirects the bare root to `www`, and a **subdomain** (like `courses`) can be connected with a plain CNAME record at any DNS host. So DNS moves first, days before the cutover, to a **Cloudflare account you own** (the plan in `docs/TODO.md`, "Move Quill & Cup DNS to Cloudflare"), with the same records, so that nothing changes for visitors. Only then do the cutover steps become a few record edits in a place you control.

What the Kajabi article does **not** say, and you should verify early (Part 3 does): whether Kajabi keeps serving `www.quillandcup.com` once its name servers are no longer in use. Moving the name servers early gives you time to find out. The same article warns: "Each Kajabi site can have only one custom domain connected at a time", so switching Kajabi to `courses` means removing `www` first (Part 5).

---

## Part 1. Prep

### 1.1 Save the "before" picture
Do all of these; they are your rollback.
1. Kajabi → Settings → Domain Settings → DNS Settings (`app.kajabi.com/admin/sites/<id>/custom_domain/dns_settings`). Print or save the whole page as a PDF (done once on 2026-11-22; the records are in the table below). Do it again right before Part 3 in case something changed.
2. Kajabi → Domain Settings (the page above DNS Settings): screenshot what it says about the custom domain and what records Kajabi asks for.
3. Squarespace → Domains → quillandcup.com → DNS Settings: screenshot, including Email Forwarding → Manage rules (the list of forwarding addresses, and where each goes).
4. In a terminal, save today's public answers (copy the output into a note outside the repo):
   ```
   dig quillandcup.com A
   dig quillandcup.com AAAA
   dig www.quillandcup.com A
   dig quillandcup.com MX
   dig quillandcup.com TXT
   dig _dmarc.quillandcup.com TXT
   dig quillandcup.com NS
   ```
5. The records in **Kajabi's DNS Settings as of 2026-11-22** (the whole page; every one must exist, with the same value, in Cloudflare before the name servers move). Copy long values (keys, DKIM targets) from Kajabi's page or the saved PDF, never retype them. Names below are relative to `quillandcup.com`.

| Name | Type | Value | What it is for |
|---|---|---|---|
| `@` (the bare root) | CNAME | `endpoint.mykajabi.com` | Kajabi's site. Kajabi's DNS flattens it, which is why `dig` shows Cloudflare addresses. Cloudflare can hold a CNAME on the bare root; see Part 3. **Changes at cutover.** |
| `www` | CNAME | `endpoint.mykajabi.com` | Kajabi's site today. **Changes at cutover.** |
| `@` | MX | `10 mxa.mailgun.org`, `10 mxb.mailgun.org` | Squarespace email forwarding (mail to `@quillandcup.com`). **Never change.** |
| `@` | TXT | `v=spf1 include:mailgun.org ~all` | SPF for the above. **Never change.** |
| `@` | TXT (2 records) | `stripe-verification=…` | Stripe domain verification. Copy exactly. |
| `_dmarc` | TXT | `v=DMARC1; p=none; rua=mailto:dmarc_kjb@kajabi.com,mailto:dmarc_agg@vali.email; fo=1; pct=100; rf=afrf;` | Reports only (`p=none`), nothing is blocked. |
| `k1._domainkey` | TXT | `k=rsa; p=…` (long key; copy from Kajabi) | DKIM, Kajabi's mail. |
| `k2._domainkey`, `k3._domainkey` | CNAME | `dkim2.mcsv.net`, `dkim3.mcsv.net` | DKIM, Mailchimp (Ania's newsletter). |
| `kjbm` | MX | `10 mxa.mailgun.org`, `20 mxb.mailgun.org` | Kajabi's sending subdomain. |
| `kjbm` | TXT | `v=spf1 include:mailgun.org ~all` | SPF for it. |
| `_dmarc.kjbm` | TXT | `v=DMARC1; p=none; …` (the Mailgun/ondmarc one; copy from Kajabi) | DMARC reports for it. |
| `smtp._domainkey.kjbm` | TXT | `k=rsa; p=…` (copy from Kajabi) | DKIM for Kajabi's mail. |
| `email.kjbm` | CNAME | `mailgun.org` | Kajabi's sending. |
| `bounce` | CNAME | `custom-email-domain.stripe.com` | Stripe sends email as quillandcup.com. |
| Six Stripe DKIM names: `cv5ejcs6du7ah6wj25qo3q5iufv3mlyk._domainkey`, `fp5ycxdzqdq56iqa7sibp3rb3jyriboy._domainkey`, `hv646m4ogwuosoyoszuhfbesuxy6oi26._domainkey`, `ji63dnlxilnqouh67h3kiq4aidgwvwyy._domainkey`, `jiqqxxufiv7s6sbgm5uhaumoifl63hvy._domainkey`, `tsgai3nwxez4ete37d573sqaq5s6zgtg._domainkey` | CNAME | each to `<same first part>.dkim.custom-email-domain.stripe.com` | Stripe's DKIM (the names above came from reading the PDF; check each against Kajabi's page). |
| `hub` | CNAME | `7abcdafdd394d748.vercel-dns-017.com` | The Hub. |
| `bounce.hub` | CNAME | `send.forge.rmta.net` | The Hub's Resend sending (verify in Resend). |
| `rbounce.hub` | CNAME | `rsend.forge.rmta.net` | The same. |
| `resend._domainkey.hub` | TXT | `p=…` (long key; copy from Kajabi) | DKIM for the Hub's email through Resend. |

6. Check this table against Kajabi's page line by line (the page's A Record and SRV Record sections are empty). Also check Resend (Domains) and Mailchimp (Domains) for any record they list that is not in the table.

### 1.2 Decide and prepare
- Pick a **quiet time** for the cutover: early morning Eastern, inside the target window (Dec 28 to 30), not a billing day. Check Kajabi → Sales for when subscriptions renew in bulk.
- The **top pages** come from Google Analytics (Kajabi's own numbers are inflated), 30 days to 2026-11-22: `/login`, `/library`, `/` , `/products/quill-cup-membership`, `/products/the-ready-writer`, `/waitlist`, `/hedgie-books`, `/blog`, `/products/the-ready-writer/categories/<id>`, `/about`, plus `/free-trial` (the Join link). They are in `scripts/data/redirect-check-urls.txt` with the expected outcome (`kajabi`, except `/` and `/login`). Kajabi → Website → Pages lists 16 website pages (some are System pages) and Kajabi → Pages → Landing lists the landing pages: write down each page's address and add any that is not in the list, since Analytics only shows pages someone visited. Add anything from Google Search Console → Performance → Pages, your Instagram bio, and the links in your welcome and automation emails. Only about 1,300 page views a month are tracked, so a handful of real visitors is a big share: check each of these by hand too (Part 7).
- Draft the **member heads-up** (below). Send it 2 days before.
- Check whether your Vercel account can add the root domain (you must be an owner or member of the project's team).

### 1.3 Member heads-up (draft)
> **Subject:** A short sign-in change on quillandcup.com
>
> On [date] we're moving the Quill & Cup website to its new home. Your courses and billing stay in Kajabi, now at courses.quillandcup.com. You'll be signed out of Kajabi once, so you'll sign in again with the same email. Every old link keeps working. If anything looks wrong, write to support@quillandcup.com.

---

## Part 2. Email safety

Email is where a DNS move hurts silently. The rules:
- **Never change or remove** the root MX and SPF records (Squarespace forwarding) or any DKIM, DMARC, Stripe or Resend record in the table above.
- The root SPF is `v=spf1 include:mailgun.org ~all`. It has one `include`, well under the 10-lookup limit. Don't add to it. Kajabi, Stripe, Resend and Mailchimp each send through their own subdomain or DKIM key, not through this SPF line, and DMARC is `p=none`.
- **The root MX and SPF must be added by hand in Cloudflare.** They are Squarespace email forwarding, and Squarespace only adds them itself when its own name servers are used. Without them, mail to `@quillandcup.com` (including `support@`) bounces. They are in the Part 1 table; add each exactly once, and test a message right after the switch.
- There is no CAA record today, so any certificate authority may issue; Vercel's and Kajabi's will work. If you ever add one, it must allow `letsencrypt.org` (Vercel) and whatever Kajabi tells you.
- **DNSSEC** is off today (no DS record), so there is nothing to carry over.

After the name-server switch (Part 3) and after the cutover (Part 5), send a test from each sender and open "Show original" in Gmail; look for `SPF: PASS`, `DKIM: PASS` and `DMARC: PASS` (or `p=none` with a pass on either SPF or DKIM):
1. Kajabi: send yourself an email from a Kajabi automation or broadcast.
2. Mailchimp: Ania sends a test of the newsletter to you.
3. Squarespace forwarding: from another account, write to a forwarding address and confirm it arrives.
4. Stripe: Dashboard → Settings → Emails → send a test receipt (verify in your dashboard).
5. The Hub: request a sign-in link on `hub.quillandcup.com/login` for a staff address.

---

## Part 3. Move DNS to Cloudflare

Target: **Dec 25 to 27**, invisible to visitors. The goal: the same records, answered from a Cloudflare account you own instead of Kajabi's. Do this **at least 2 days before the cutover**, because a name-server change can take up to 48 hours to reach everyone, and because this is the step that might surprise us (see "Why DNS has to move first"). Pick a quiet early morning; traffic is small over the holidays, so a problem is cheap if you catch it early.

Cloudflare's Free plan is enough (as far as I know it costs nothing; check the sign-up page). Keep **every record DNS-only** (the grey cloud, not the orange one): email records cannot be proxied, and putting Cloudflare's proxy in front of Vercel has trade-offs (see `docs/TODO.md`, "Move Quill & Cup DNS to Cloudflare"). Your registration stays at Squarespace; only the name servers change.

1. **Create the account.** Sign up at `dash.cloudflare.com`, turn on two-factor sign-in (profile → Authentication), and add a second person as a member or owner so the account is not one laptop (verify the menu names in your dashboard).
2. **Add the site.** "Add a domain" → `quillandcup.com` → the Free plan. Cloudflare scans public DNS and offers to import what it finds. It will miss records and may import the wrong ones (for example the Kajabi Cloudflare addresses it sees on the bare root and `www`). Delete any imported `@` and `www` A/AAAA records, then add the records from the table in 1.1 **by hand**, every one, with Proxy status set to **DNS only**.
   - `www`: CNAME to `endpoint.mykajabi.com`, exactly as Kajabi has it (Kajabi's article documents a CNAME as the way to connect a `www` or other subdomain from an outside DNS host).
   - The bare root `@`: Kajabi has a CNAME to `endpoint.mykajabi.com` there, and Cloudflare can hold a CNAME on the bare root. Copy it (DNS only). Kajabi's article says Kajabi itself cannot verify a bare root through a CNAME, so the bare root may stop loading until the cutover; it only ever redirected to `www`, almost all traffic is on `www`, and Part 5 fixes it.
   - `@` MX (`10 mxa.mailgun.org`, `10 mxb.mailgun.org`) and the `@` SPF TXT: add them by hand, exactly as the table says. They are Squarespace email forwarding (`support@` and others). **Never skip these**: if they are missing after the switch, mail to `@quillandcup.com` bounces. Forwarding already works today with the MX records held in Kajabi's zone, so it does not depend on Squarespace's own DNS.
   - Leave the TTL on Auto (5 minutes for DNS-only records; verify in the dashboard).
3. **Check Cloudflare's answers before switching.** The dashboard shows two assigned name servers (for example `xxx.ns.cloudflare.com`). For each name in the table, ask them directly and compare to the "before" answers:
   ```
   dig @<cloudflare-nameserver> quillandcup.com MX
   dig @<cloudflare-nameserver> quillandcup.com TXT
   dig @<cloudflare-nameserver> www.quillandcup.com CNAME
   dig @<cloudflare-nameserver> hub.quillandcup.com CNAME
   ```
   (repeat for each name in the table). Don't switch until every one matches.
4. **Switch the name servers at Squarespace.** Domains → quillandcup.com → DNS → Domain Nameservers → use custom nameservers, and enter the two Cloudflare gave you, replacing Kajabi's (verify the wording in your dashboard). DNSSEC is off today, so there is nothing to disable. This is the step that is slow to undo.
5. **Wait for Cloudflare to say the domain is "Active"** (minutes to hours; it emails you). Then check from outside:
   ```
   dig +short quillandcup.com NS
   dig +short quillandcup.com NS @8.8.8.8
   dig +short quillandcup.com NS @1.1.1.1
   ```
   Open `https://www.quillandcup.com`, sign in to Kajabi, load a course, and do the email tests in Part 2, including a message to `support@quillandcup.com`, and check the Resend domain still shows verified.
6. **Do not edit or delete anything in Kajabi's DNS Settings.** It stays as it was, as your rollback.
7. **Wait until the public resolvers above all show Cloudflare's name servers** (up to 48 hours) before starting Part 5.

**Undo (Part 3):** set the name servers back to `jermaine.ns.cloudflare.com` and `joyce.ns.cloudflare.com` in Squarespace. Kajabi's records are untouched, so the site and email carry on; the change takes up to 48 hours to spread.

**If, after the switch, Kajabi shows the domain as disconnected or `www` stops loading**, read Kajabi's message and fix it there; the documented fallback is to remove the domain in Kajabi and reconnect `www` with the CNAME method (Kajabi → Settings → Site settings → Domain → Set up custom domain → Create subdomain for Kajabi site). If `www` is down and you can't fix it in minutes, use the undo above.

Note: once Kajabi's name servers are no longer used, a record Kajabi adds later (for example a new email-sending record) will not appear on its own. If Kajabi shows a warning about the domain, read what it asks for and add that record in Cloudflare.

---

## Part 4. Code and readiness (before the cutover)

**State (2026-12-24):** the code is merged and deployed, everything behind one switch, `publicSiteLive` in `config/app.ts`, committed as `false`. While it is `false` nothing changes for members or visitors: the Hub host serves everything as before, and the root host and `www` are still Kajabi's. The cutover PR (**#2189**, a draft) changes that one line to `true`; revert it to undo the code side.

What is deliberately **not** part of the launch: the other landing pages. Only `home` is published as the root's homepage; every other old Kajabi address goes to Kajabi through the fallback, and each page is migrated later one at a time (Part 9; the bare-address landing pages PR, #1717, is not needed for launch).

### Ready check (do the day before; all must be true)

| Check | State |
|---|---|
| The `home` landing page is published (`/admin/pages/home`; `hub.quillandcup.com/p/home` returns 200) | done 2026-12-24 |
| Vercel has `quillandcup.com` and `www.quillandcup.com` on the project, both Production (Vercel → hub → Settings → Domains). The apex must **not** redirect to `www` (Vercel's add dialog ticks "Redirect apex domain to www" and sets a 308: untick it / edit it to "Connect to an environment"). Both show "Invalid Configuration" until DNS points at Vercel. | done 2026-12-24 |
| Vercel wants these two records (both DNS only, proxy disabled): CNAME `@` and CNAME `www`, each to `7abcdafdd394d748.vercel-dns-017.com.` (the same value as the `hub` record) | known |
| Cloudflare shows `quillandcup.com` as Active and `dig +short quillandcup.com NS` shows `cory` and `reza` on 8.8.8.8, 1.1.1.1 and 9.9.9.9 | check |
| `www.quillandcup.com` still loads from Kajabi, no Kajabi domain warning | check |
| The member heads-up email went out at least a day ahead (1.3) | you |
| You are **signed in to Kajabi** in the browser used on the day (a Kajabi sign-in needs your password and a code; Claude can't enter either), and have your phone for Squarespace/Cloudflare codes | you |
| A quiet early morning (Eastern), not Dec 31 or Jan 1; `main` is green (`gh run list --branch main --limit 3`) | check |

---

## Part 5. The cutover

Allow about an hour. The order is chosen so that the only visible gap is a few minutes, and so the Hub side can be checked and undone **before** anything about Kajabi or DNS moves.

**Why the switch goes first:** the flip deploy takes about 15 to 20 minutes (the tests run first) and, until the root points at Vercel, it changes only what the Hub host does: the Hub login page gets the Kajabi sign-in link, and `/p/<slug>` (and `/w/<handle>`, once writer profiles are switched on; they are off today) on `hub.quillandcup.com` start redirecting to the root. Nothing else is visible, and a bug can be undone by reverting one PR with Kajabi and DNS untouched. Doing DNS first would instead leave every old Kajabi link on the Hub's sign-in page for those 15 to 20 minutes.

1. **Flip the switch.** Mark PR #2189 ready (auto-merge does the rest). Watch the `main` run to the end (`gh run list --branch main --limit 3`, then `gh run watch <id> --exit-status`), and confirm the merge commit is in the `production` tag (`git fetch origin +refs/tags/production:refs/tags/production`, then `git merge-base --is-ancestor <sha> production`).
2. **Check the Hub host only** (no DNS yet): `hub.quillandcup.com/login` loads and shows "Still on Kajabi? Sign in there"; you can sign in; `hub.quillandcup.com/p/home` redirects to `quillandcup.com/` (which is still Kajabi's for a few minutes: expected; if writer profiles are on by then, `/w/<handle>` does the same). If anything about members is wrong, **revert #2189 now**; nothing else has moved. From here on, do steps 3 to 5 straight away.
3. **Kajabi: remove the old domain.** Kajabi allows only one custom domain, so `www` has to go before `courses` can be added: Settings → Site settings → Domain → the "…" menu next to the domain → Remove. Kajabi says this "isn't instant" and can take a few minutes. From here until step 5 the Kajabi site is down on its old address.
4. **Kajabi: add the subdomain.** Same page → Set up custom domain → "Create subdomain for Kajabi site". Enter `quillandcup.com` and the subdomain `courses`, click Next. Kajabi shows the exact CNAME **Host** and **Target** (its screen "is the source of truth"). Don't click Done yet.
5. **Cloudflare DNS: three edits in one sitting** (DNS records page; every record stays **DNS only**, grey cloud):
   1. Add `courses`: CNAME to the target Kajabi showed.
   2. Edit `www`: CNAME, content `7abcdafdd394d748.vercel-dns-017.com` (it was `endpoint.mykajabi.com`).
   3. Edit `@` (the bare root): CNAME, content `7abcdafdd394d748.vercel-dns-017.com` (same).
   Leave every other record alone, especially MX, SPF, DKIM, Stripe and Resend.
6. **Kajabi: click Done, then verify the domain** (the wording may differ). Load `https://courses.quillandcup.com` when Kajabi says it is ready; the certificate is Kajabi's and no timing is promised. In Vercel → Domains click refresh until both domains read "Valid Configuration" (a couple of minutes; Vercel then issues their certificates).
7. **Check at once** (Part 7): `pnpm check:redirects` from a checkout of `main`, then the manual list.

**Undo:**
- **Before step 3:** revert #2189. That is all.
- **After step 5:** put DNS back first: Cloudflare `www` and `@` CNAMEs back to `endpoint.mykajabi.com` (DNS only) and delete `courses`; in Kajabi remove `courses` and reconnect `www` by the CNAME method (Settings → Site settings → Domain → Set up custom domain → Create subdomain for Kajabi site, with the subdomain `www`). With the 5-minute TTL, DNS is back in about 5 to 10 minutes plus Kajabi's verification. Then revert #2189 so the Hub host stops redirecting.

**Who does what:** Claude can drive the Vercel, Cloudflare and Kajabi screens in your Chrome and run the checks; you handle the Kajabi sign-in and any verification codes, and decide go/no-go at each check.

---

## Part 6. Sign-in, cookies, payments

**Sign-in and cookies**
- Hub sessions are cookies for `hub.quillandcup.com` only (no `Domain` attribute, `SameSite=Lax`). They stay host-only on purpose: a cookie shared across `.quillandcup.com` would also be sent to Kajabi and to the public pages, with no benefit, since the signed-in app stays on `hub`. Nobody is signed out of the Hub by this change.
- Members **are signed out of Kajabi once**: its cookies were for the old address, and Kajabi now lives on `courses.quillandcup.com`. They sign in again with the same email. That is what the heads-up says.
- Kajabi's old cookies (`_kjb_session`, `_csrf_token`, `AWSALB*`) on `www.quillandcup.com` are harmless: the browser may send them to the Hub, which ignores them, and they expire within a day to a week. Nothing to do.
- **Supabase** (Site URL, redirect list, email templates, SMTP): **no change**, since the app address does not move. Verify in the Supabase dashboard (Authentication → URL Configuration) that the Site URL is still `https://hub.quillandcup.com/auth/callback`.
- **HSTS**: `hub.quillandcup.com` sends it (2 years, no `includeSubDomains`). The root and `www` did not send it. Don't add `includeSubDomains` or `preload` for `quillandcup.com`: it would force HTTPS on `courses` before Kajabi's certificate is proven, and is hard to take back.

**Payments**
- The Hub has no Stripe checkout or webhook code yet, so nothing in the Hub needs updating. Billing is still Kajabi's.
- In Stripe → Developers → Webhooks, look for any endpoint with a `quillandcup.com` address. Kajabi's own webhooks use Kajabi's addresses, so there should be none; if there is one, tell me before changing it.
- Keep the Stripe `bounce` and DKIM records (Part 1 table).
- Do a **test purchase** on `https://courses.quillandcup.com` end to end (a low-price offer with a 100% coupon, or Kajabi's test mode if it has one; verify in the dashboard). Confirm the receipt arrives and shows the right sender.
- Subscriptions renew at Stripe/Kajabi, not through your domain. A day later, Kajabi → Sales → Transactions: confirm renewals still succeeded.

---

## Part 7. Verify right after the cutover

1. **The script** (it only reads; run it from a checkout of `main` that includes the flip, since the expected answers come from `config/app.ts`; it tests the root domain by default):
   ```
   pnpm check:redirects
   ```
   Every line should say it matches. Add your real top URLs to `scripts/data/redirect-check-urls.txt` first, with the outcome `kajabi`. Lines that mismatch are listed with the status and destination actually received.
2. **By hand**, in a private window and then on your phone (mobile data, not Wi-Fi):
   - `https://quillandcup.com` shows the Hub homepage with Join and Member login.
   - `https://www.quillandcup.com` goes to `https://quillandcup.com`.
   - Member login goes to `hub.quillandcup.com/login`; "Still on Kajabi? Sign in there" goes to the Kajabi login.
   - `https://quillandcup.com/library`, a course deep link, an offer or checkout link, a landing page and a blog post each land on the same address at `courses.quillandcup.com`, query intact (try `?utm_source=instagram&coupon=TEST`).
   - Your Instagram link-in-bio and the links inside a Kajabi automated email (send one to yourself).
   - A writer profile on the root (`https://quillandcup.com/w/<handle>`) loads; the same address on `hub.quillandcup.com` redirects to the root.
3. Email tests (Part 2).
4. Slack: type a Hub slash command and click a Hub button in Slack (they use `hub.quillandcup.com`, unchanged).

---

## Part 8. Rollback and the alternative

**If the problem is the Hub code:** revert the PR (one at a time, newest first); DNS stays.

**If `www` stops working on Kajabi after the name servers move (Part 3, step 2) and the CNAME reconnect does not fix it:** ask Kajabi support, or put the whole zone in a Cloudflare account you control with the same records; Kajabi only needs `www` and `courses` as CNAMEs, so either DNS host works. That needs a rewrite of Part 3; ask before starting it.

**If DNS is wrong after the cutover:** records come back within the TTL (5 minutes if set in Part 3; 4 hours if you left the default). The name-server change itself (Part 3) can take up to 48 hours, which is why it is done early and never on cutover day.

---

## Part 9. After launch (first weeks)

- **Search Console**: add `https://courses.quillandcup.com` as a property, and keep the root (the new `https://quillandcup.com` property if you use a URL-prefix property). Submit the root's sitemap (`https://quillandcup.com/robots.txt` lists it). Kajabi's own sitemap is on `courses`.
- **Watch what people still use**: Vercel → the project → Logs / Observability, filter the root host for 307 responses. Or from the terminal (read-only): `node_modules/.bin/vercel logs --project hub --scope <team> --environment production --since 24h --status-code 307`. The paths that show up most are the Kajabi pages to rebuild next.
- Update the Instagram bio, email templates and Kajabi's own internal links (Kajabi → Website → navigation and email footers) so they point to their new addresses directly. Fewer redirects, fewer surprises.
- **Kajabi's "system" pages stay up.** Kajabi marks some website pages as System (Home, Blog, Blog Post, and probably Login and Library) and says it "cannot change statuses of system pages", so they can't be unpublished. After the cutover `courses.quillandcup.com/` still shows Kajabi's old home page, and every "Home" link or logo in Kajabi's header, footer and automated emails still lands on it, not on the Hub's homepage. In Kajabi → Website → Navigation (and Settings → Site details / email footers; verify the menus in your dashboard) point the logo and "Home" links at `https://quillandcup.com`. Kajabi's other website pages (About, Contact, Verified Service Providers, and so on) are ordinary pages that stay reachable at the same path on `courses`; the root redirects to them until the Hub has its own.
- Change `joinUrl` and the homepage content in `config/app.ts` and `src/app` as pages are rebuilt.
- **Pages imported from Kajabi** (`docs/product/LANDING_PAGES.md`, "Importing from Kajabi") link to other Kajabi pages by their root-relative path (`/waitlist`, `/free-trial`) and to offers by their root-relative checkout path (older imports may hold the absolute Kajabi address, which also works, with one extra redirect). After the cutover, click each such button once: a path with a Hub page at that address opens it, any other opens the Kajabi page on the courses site. A Hub landing page lives at `/p/<address>` unless its address is also named in `src/lib/root-routing.ts`, so a Hub page meant to answer at `/waitlist` needs that.

## End state: retiring Kajabi pages one at a time

1. Build the Hub page at the same path (a new top-level page must be named in `src/lib/root-routing.ts`; a test fails if it is not).
2. Merge it. From then on that path is served by the Hub; every other path still redirects.
3. When a Kajabi page is gone for good, add an entry in `src/lib/root-redirects.ts` with `permanent: true` (308) pointing at its replacement. Use permanent only for these; browsers cache it and search engines move the ranking.
4. When the last page is gone and no member uses Kajabi: stop the fallback (the Kajabi branch of `decideRoute` in `src/lib/root-routing.ts`; unknown paths then 404), cancel the Kajabi plan, and remove `courses.quillandcup.com`'s DNS record and the Kajabi DKIM, `email.kjbm` and `k1` records. Keep the MX/SPF, Stripe, Resend and Mailchimp records. Remove `kajabiCoursesUrl` and related config in the same PR.
