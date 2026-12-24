# Inviting Users to Hedgie Hub

> **Status:** living. **Last reviewed:** 2026-12-23. Review: yearly. Kept up to date with the code; if it is wrong, fix it.

<!-- START doctoc generated TOC please keep comment here to allow auto update -->
<!-- DON'T EDIT THIS SECTION, INSTEAD RE-RUN doctoc TO UPDATE -->

- [Overview](#overview)
- [New members: the welcome email](#new-members-the-welcome-email)
- [Current Method: Supabase Studio](#current-method-supabase-studio)
  - [Step 1: Access Supabase Studio](#step-1-access-supabase-studio)
  - [Step 2: Invite User](#step-2-invite-user)
  - [Step 3: Set User Role](#step-3-set-user-role)
- [User Roles](#user-roles)
  - [Admin](#admin)
  - [Assistant (Future)](#assistant-future)
  - [Member (Future)](#member-future)
- [Automated Role Assignment](#automated-role-assignment)
- [Future Enhancement: In-App Invite Management](#future-enhancement-in-app-invite-management)
- [Security Notes](#security-notes)
- [Troubleshooting](#troubleshooting)
  - [User didn't receive invite email](#user-didnt-receive-invite-email)
  - [User can't sign up](#user-cant-sign-up)
  - [User has wrong role](#user-has-wrong-role)
- [Related Documentation](#related-documentation)

<!-- END doctoc generated TOC please keep comment here to allow auto update -->

## Overview

How an admin invites a new member to the Hedgie Hub, since public signups are turned off. Public signups are **disabled** for security. Only admins can invite new users.

## New members: the welcome email

A member who just joined (active, not staff, first joined within the last 14 days, `welcomeWindowDays` in `config/app.ts`) does not need an invite once the Hub's welcome is live: the nightly member job makes their login and emails them how to sign in (`docs/product/WELCOME_EMAIL.md`). It is in dry run today (the `welcome_email` flag), and Kajabi's welcome still covers new members, so invite by hand as below for anyone who needs access now, and for staff, admins and members who joined earlier.

## Current Method: Supabase Studio

### Step 1: Access Supabase Studio

**Local Development:**
- Open http://127.0.0.1:54323
- Navigate to Authentication → Users

**Production:**
- Go to your Supabase project dashboard
- Navigate to Authentication → Users

### Step 2: Invite User

1. Click **"Invite User"** button
2. Enter the user's email address
3. Select **"Send invite email"**
4. User will receive an email with a secure link to set their password

### Step 3: Set User Role

After the user signs up:

1. Go to the SQL Editor in Supabase Studio
2. Run this query to set their role:

```sql
-- Set user as admin
UPDATE user_profiles 
SET role = 'admin' 
WHERE email = 'user@example.com';

-- OR set as assistant (read-only)
UPDATE user_profiles 
SET role = 'assistant' 
WHERE email = 'user@example.com';
```

## User Roles

### Admin
- Full access to all features
- Can import/export data
- Can manage prickle types, aliases, and calendar events
- **Default role for all new users**

### Assistant (Future)
- Read-only access to member data
- Can view attendance and engagement metrics
- Cannot edit, delete, or import data

### Member (Future)
- Can view only their own profile and attendance history
- Cannot access other members' data
- Cannot access admin tools

## Automated Role Assignment

By default, all new users are assigned the `admin` role automatically via a database trigger.

To change the default role for new users, update the trigger function:

```sql
CREATE OR REPLACE FUNCTION create_user_profile()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO user_profiles (id, email, role)
    VALUES (NEW.id, NEW.email, 'assistant') -- Change default here
    ON CONFLICT (id) DO NOTHING;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
```

## Future Enhancement: In-App Invite Management

Planned features for a future update:

1. **Invite Management Page** (`/dashboard/admin/invites`)
   - List pending invites
   - Send new invites with pre-set role
   - Revoke unused invites

2. **Email Templates**
   - Custom welcome emails
   - Role-specific onboarding instructions

3. **Invite Tokens**
   - Generate secure invite links
   - Set expiration dates
   - Track who invited whom

## Security Notes

- Public signups are disabled in `supabase/config.toml` (`enable_signup = false`)
- Only authenticated users can invite others
- Invite emails use Supabase's secure authentication flow
- Users must verify their email before accessing the portal

## Troubleshooting

### User didn't receive invite email

**Local Development:**
- Check Mailpit at http://127.0.0.1:54324
- All emails in local dev go here instead of being sent

**Production:**
- Check the Resend dashboard (https://resend.com/emails) for delivery status and bounces
- Check Supabase Auth logs for SMTP errors
- Verify the sending domain is still verified in Resend, and run `pnpm config:diff` to check the SMTP settings in Supabase haven't drifted from `config.toml`
- Check user's spam folder

**Production email setup (Resend SMTP, managed as config-as-code):**

Production's auth config, including SMTP and the email templates, lives in the `[remotes.prod]` block of `supabase/config.toml`.

1. In Resend, add and verify the sending domain `hub.quillandcup.com` (custom return path `bounce`, so bounces go to `bounce.hub.quillandcup.com`) and add the DNS records it gives you. Leave open/click tracking off — the emails contain single-use links that shouldn't go through a tracking redirect. Then create a sending-only API key.
2. Put `RESEND_API_KEY` in `.env.prod` (gitignored). `config.toml` reads it as `env(RESEND_API_KEY)`.
3. Log the CLI in with `supabase login`. Don't put `SUPABASE_ACCESS_TOKEN` in `.env.prod`: `pnpm config:*` loads that file, and a stale token there overrides your login.
4. If you edited `supabase/emails/*.tsx`, run `pnpm templates:render` to regenerate `supabase/templates/*.html`.
5. `pnpm config:diff` (read-only) to preview what would change on production. Read it before pushing. Two remote-only differences always show and are harmless, because undeclared properties are left unchanged: `auth.sms.twilio.enabled` (see the comment in `config.toml`) and `storage.image_transformation.enabled`. Config that points at SQL, such as the access token hook, must only be pushed after its migration is live on production. See "Supabase config as code" in `.claude/rules/config-as-code.md`.
6. `pnpm config:push` to apply. It pushes the SMTP settings, the templates and subjects, and every other setting declared in `config.toml`.
7. Send a test sign-in link to your own email.

### User can't sign up

- Confirm `enable_signup = false` in config (this is correct)
- Users must be invited by an admin through Supabase Studio
- Cannot use the signup form directly

### User has wrong role

Run this query to update:

```sql
UPDATE user_profiles 
SET role = 'admin'  -- or 'assistant' or 'member'
WHERE email = 'user@example.com';
```

Admin pages and actions see the new role immediately. The `/admin` redirect in `src/proxy.ts` reads it from the `app_roles` claim in the user's access token, which updates when the token refreshes (up to 1 hour, `auth.jwt_expiry`). A newly promoted admin who lands on `/no-access` should sign out and back in.

## Related Documentation

- [RLS Security](../trust/RLS_SECURITY.md) - Row Level Security and permissions
- [TODO](../TODO.md) - Future RBAC enhancements
