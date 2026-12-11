# Orbit — Freelance & Project Management Platform

Orbit is a responsive freelance and project-management workspace.

## Supabase project

Orbit is connected to Supabase project `cxwwpsepuanhbmynvpvx` in EU West (Ireland).

- `supabase-config.js` contains the project URL and a publishable browser key. Publishable keys are designed for browser use.
- Never put a Supabase secret or service-role key in frontend code.
- `cloud.js` manages email/password auth, session restoration, workspace switching and cloud persistence.
- `supabase/functions/orbit-team/index.ts` is the authenticated server-side team endpoint. It uses Supabase's `@supabase/server` user-auth wrapper and its server-only admin client to send Auth invitations and administer memberships. The function's platform JWT pre-check is disabled because the wrapper performs the user-JWT verification itself; do not remove that wrapper or change the endpoint to public access.
- SQL migrations are in `supabase/migrations/`.

## First-time setup

1. Open Orbit and create an account or sign in.
2. Confirm your email if Supabase Auth requests it.
3. New accounts receive a private workspace and the owner role unless a valid invitation already exists for their email.
4. Open **Team** in the top bar to invite people, change roles, remove members, and switch workspaces.

### Invitations and shared workspaces

- Owners and admins can invite people by email as a client or freelancer. Only the owner can invite or promote another admin.
- With custom SMTP configured, new accounts receive a Supabase Auth invitation email. The invitee confirms the address and signs in; the matching invitation is accepted automatically. Until SMTP is configured, or if delivery fails, Orbit keeps the invitation pending and the invitee can sign up or sign in with that email to accept it.
- Invitations are tied to the invited email, expire after 7 days, and can only be accepted once.
- If the email already belongs to an Orbit account, Supabase Auth does not send another invite email to that confirmed account. The pending invitation is stored and is accepted when that person next signs in or presses **Refresh** in the Team panel.
- If the email provider is missing or temporarily unavailable, Orbit keeps the pending invitation instead of deleting it. Ask the invitee to create an account or sign in using the invited email, then refresh Team to accept it.
- A person can belong to more than one workspace and switch between them from the Team panel.
- Owners cannot be removed or demoted in the Team panel. Admins cannot promote or remove other admins. Ownership transfer is not yet available.
- If the app is hosted on a custom domain, add that exact origin to Supabase **Authentication → URL Configuration → Redirect URLs**. The invite link redirects to the origin that initiated the invite.
- Configure a production SMTP provider in Supabase Auth before relying on invitation emails. The default Supabase sender is test-only, limited to a small number of messages per hour, and can send only to project team addresses.

### Production email setup (Resend)

1. Create a Resend account and add a domain you control under **Domains**.
2. Publish the DNS records Resend provides and wait until the domain is verified. Use a dedicated sending subdomain such as `auth.yourdomain.com` where practical.
3. Create a Resend API key. Keep it private; never add it to `supabase-config.js` or browser code.
4. In Supabase, open **Authentication → Emails → SMTP Settings** (the SMTP settings are also available from Project Settings → Authentication).
5. Enable custom SMTP and enter:

| Supabase field | Value |
|---|---|
| Sender email | `no-reply@auth.yourdomain.com` (must be on the verified domain) |
| Sender name | `Orbit` |
| SMTP host | `smtp.resend.com` |
| SMTP port | `465` |
| SMTP username | `resend` |
| SMTP password | Your Resend API key |

6. Save, then test with a new email address that is not on the Supabase project team. Check Resend's Emails page and Supabase Auth logs if delivery fails.
7. Add the final hosted Orbit URL to **Authentication → URL Configuration → Redirect URLs** before sending invitations from production.

Do not use a made-up sender address or a placeholder API key. SMTP cannot be enabled until you have a verified sending domain and a real Resend API key.

## Roles and access

| Role | Workspace data | Team management | Platform settings |
|---|---|---|---|
| Owner | Read and edit shared projects/tasks | Full team controls | Full |
| Admin | Read and edit shared projects/tasks | Invite clients/freelancers, manage members | Full |
| Client | Read and edit shared workspace data | No | No |
| Freelancer | Read and edit shared workspace data | No | No |

The shared application state is stored in `orbit_workspace_data` under `app_state`. Platform settings are stored separately under `platform_settings`, which is writable only by owners/admins. User directory sample records are no longer treated as real accounts; Team displays actual Supabase memberships.

## Security model

- Row Level Security is enabled on all Orbit tables in the exposed `public` schema.
- Workspace membership is checked by database policies. A member can only read and edit workspaces they belong to.
- Platform settings are protected separately from shared project/task data.
- Invitation rows have no browser grants and explicit deny policies for `anon` and `authenticated`; only the trusted Edge Function can access them.
- The Edge Function requires a valid user JWT and independently checks workspace membership and role before privileged operations.
- The bootstrap trigger creates a profile and a personal workspace only when no valid pending invitation exists.
- Profiles are visible only to people sharing a workspace; users can update their own display name but not their email identity.
- Authorization never depends on user-editable Auth metadata.

## Current scope and remaining integrations

- Dashboard, projects, tasks, talent, proposals, messages, finance and workspace admin UI are implemented.
- Multi-user memberships, invitations, role changes, workspace switching and shared project/task state are connected to Supabase.
- Existing-account invites are surfaced through the next sign-in or Team refresh rather than a separate email notification.
- Payment processing, escrow settlement, actual invoices, email messaging between members, ownership transfer and server-side user suspension are not connected yet. Finance and escrow screens remain workflow demonstrations, not payment rails.
- The production website is deployed at https://orbit-m-jay-group.vercel.app. Browser end-to-end invitation testing with two independent real email accounts is still recommended before onboarding customers.

## Development

Serve this folder over HTTP (for example, `python -m http.server 4173`) and open the local URL. The Supabase JavaScript client is loaded from a pinned CDN version. If the client cannot load, Orbit falls back to local demo mode.
