/**
 * POST /api/invites/email: emails the link for an invite the caller just created with
 * create_invite. The SPA shows the link either way, so this is best effort for the client, but the
 * Worker is careful about what it sends: everything is checked as the caller, under RLS.
 *
 *  1. The caller is an owner or admin of the workspace (their own workspace_members row).
 *  2. A pending invite for that address exists there (admins can read pending invites).
 *  3. The token belongs to that invite. token_hash is not readable by clients, so instead the
 *     security-definer invite_preview(token) must describe the same invite: same address, same
 *     role, same workspace. Without this, an admin could get Orbit to mail any link to anyone.
 *
 * Only then is the email composed and sent through the Email Sending binding. Without the binding
 * or a sender address the route answers { sent: false, reason: 'not_configured' }.
 */
import type { User } from './auth';
import { ApiFailure, EMAIL, UUID, type Env } from './http';
import { composeInviteEmail, inviteLink, parseSender, type ComposedEmail, type InviteRole } from './inviteEmail';
import { rpcAsUser, selectAsUser } from './supabase';

export type InviteEmailRequest = { workspaceId: string; email: string; token: string };

export type InviteEmailResult = { sent: true; messageId: string } | { sent: false; reason: 'not_configured' };

/** create_invite issues 48 hex characters; this stays loose on length but keeps the link URL-safe. */
const TOKEN = /^[A-Za-z0-9_-]{16,256}$/;
/**
 * Characters with a meaning in an address header: lists, display names, comments, routes. EMAIL
 * (and create_invite) let them through, so `<x@a.com>` or `a,b@c.com` would reach the provider as
 * something other than one plain mailbox.
 */
const HEADER_SYNTAX = /[<>()[\]\\,;:"]/;

const bad = (message: string) => new ApiFailure(400, 'bad_request', message);

export function parseInviteEmail(body: unknown): InviteEmailRequest {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('Send { workspaceId, email, token }.');
  const b = body as Record<string, unknown>;
  const workspaceId = typeof b.workspaceId === 'string' ? b.workspaceId.trim() : '';
  const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
  const token = typeof b.token === 'string' ? b.token.trim() : '';
  if (!UUID.test(workspaceId)) throw bad('workspaceId must be a workspace id.');
  if (email.length > 254 || !EMAIL.test(email) || HEADER_SYNTAX.test(email)) throw bad('email must be an email address.');
  if (!TOKEN.test(token)) throw bad('token must be an invite token.');
  return { workspaceId, email, token };
}

export function emailConfigured(env: Env): boolean {
  return Boolean(env.EMAIL) && parseSender(env.EMAIL_FROM) !== null;
}

type Membership = { role: InviteRole; workspace: { name: string; color: string | null } | null };
type InviteRow = { id: string; email: string; role: InviteRole; expires_at: string; accepted_at: string | null };
/** invite_preview's jsonb. workspace_id is used when the function returns it, the name otherwise. */
type InvitePreview = {
  workspace_id?: string | null;
  workspace_name: string;
  workspace_color?: string | null;
  inviter_name: string | null;
  email: string;
  role: InviteRole;
  expired: boolean;
  accepted: boolean;
};

type VerifiedInvite = {
  /** The address as the invite stores it (create_invite normalises it), so the mail goes there. */
  email: string;
  workspaceName: string;
  workspaceColor: string | null;
  inviterName: string | null;
  role: InviteRole;
  expiresAt: string;
};

async function verifyInvite(env: Env, user: User, req: InviteEmailRequest): Promise<VerifiedInvite> {
  const [member] = await selectAsUser<Membership>(env, user, 'workspace_members', {
    select: 'role,workspace:workspaces(name,color)',
    workspace_id: `eq.${req.workspaceId}`,
    user_id: `eq.${user.id}`,
    limit: '1',
  });
  if (!member?.workspace || (member.role !== 'owner' && member.role !== 'admin')) {
    throw new ApiFailure(403, 'forbidden', 'Only workspace owners and admins can send invites.');
  }

  const [rows, preview] = await Promise.all([
    selectAsUser<InviteRow>(env, user, 'invites', {
      select: 'id,email,role,expires_at,accepted_at',
      workspace_id: `eq.${req.workspaceId}`,
      email: `eq.${req.email}`,
      accepted_at: 'is.null',
      limit: '1',
    }),
    rpcAsUser<InvitePreview | null>(env, user, 'invite_preview', { p_token: req.token }),
  ]);
  const invite = rows[0];
  if (!invite) throw new ApiFailure(404, 'not_found', 'There is no pending invite for that address in this workspace.');

  // The pending invite is unique per (workspace, email), so a preview with the same address, role
  // and workspace is that invite. Both addresses come from the same citext column, so JS and
  // Postgres case folding cannot disagree. Comparing names is the fallback until invite_preview
  // returns the workspace id; two same-named workspaces can only collide for an admin of both.
  const sameWorkspace = preview?.workspace_id ? preview.workspace_id === req.workspaceId : preview?.workspace_name === member.workspace.name;
  if (!preview || !sameWorkspace || preview.email.toLowerCase() !== invite.email.toLowerCase() || preview.role !== invite.role) {
    throw new ApiFailure(404, 'not_found', 'That link does not belong to this invite. Create the invite again to get a fresh link.');
  }
  if (preview.accepted) throw new ApiFailure(409, 'conflict', 'That invite has already been accepted.');
  if (preview.expired || Date.parse(invite.expires_at) <= Date.now()) {
    throw new ApiFailure(410, 'expired', 'This invite has expired. Create it again to send a fresh link.');
  }

  return {
    email: invite.email,
    workspaceName: member.workspace.name,
    workspaceColor: preview.workspace_color ?? member.workspace.color,
    inviterName: preview.inviter_name,
    role: invite.role,
    expiresAt: invite.expires_at,
  };
}

/** Counted before any lookup, so failed attempts (probing tokens, say) are throttled too. */
async function spendRateLimit(env: Env, user: User): Promise<void> {
  if (!env.INVITE_EMAIL_LIMITER) return;
  let allowed = true;
  try {
    allowed = (await env.INVITE_EMAIL_LIMITER.limit({ key: `invite-email:${user.id}` })).success;
  } catch (error) {
    // A limiter outage should not take invites down with it.
    console.error('Invite email rate limiter failed:', error instanceof Error ? error.message : String(error));
  }
  if (!allowed) {
    // The binding's window is a minute (wrangler.jsonc), so a minute is always enough.
    throw new ApiFailure(429, 'rate_limited', 'That is a lot of invite emails in a minute. Wait a moment, or share the invite links directly.', 60);
  }
}

const isLocalOrigin = (origin: string): boolean => {
  try {
    const host = new URL(origin).hostname;
    return host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host.endsWith('.localhost');
  } catch {
    return false;
  }
};

/** Anything shaped like an address, so a provider message that quotes the recipient logs without it. */
const ADDRESS = /[^\s<>()"',;:@]+@[^\s<>()"',;:@]+/g;

/**
 * Email Sending throws errors carrying an E_* code; turn the ones the user can act on into advice.
 * Its messages can quote the recipient, so addresses are cut out of anything that reaches the log.
 */
function deliveryFailure(error: unknown): ApiFailure | 'not_configured' {
  const code = (error as { code?: unknown } | null)?.code;
  const label = typeof code === 'string' ? code : 'unknown';
  const detail = (error instanceof Error ? error.message : String(error)).replace(ADDRESS, '<address>');
  switch (code) {
    case 'E_SENDER_NOT_VERIFIED':
    case 'E_SENDER_DOMAIN_NOT_AVAILABLE':
      console.error(`Invite email not sent: EMAIL_FROM's domain is not onboarded to Email Sending (${code}).`);
      return 'not_configured';
    case 'E_RECIPIENT_SUPPRESSED':
      return new ApiFailure(422, 'undeliverable', 'Orbit cannot email that address because earlier mail to it bounced or was marked as spam. Share the invite link instead.');
    case 'E_RECIPIENT_NOT_ALLOWED':
      return new ApiFailure(422, 'undeliverable', 'This server is not allowed to email that address. Share the invite link instead.');
    case 'E_VALIDATION_ERROR':
      // Every other field is ours, so this is usually the address, but log it in case it is not.
      console.error(`Invite email rejected: ${label} ${detail}`);
      return new ApiFailure(422, 'undeliverable', 'Orbit could not email that address. Check it, or share the invite link instead.');
    case 'E_RATE_LIMIT_EXCEEDED':
      return new ApiFailure(429, 'rate_limited', 'Orbit is sending a lot of email right now. Try again in a minute, or share the invite link instead.', 60);
    case 'E_DAILY_LIMIT_EXCEEDED':
      // The quota resets on Cloudflare's schedule, which the Worker cannot see: no Retry-After.
      console.error('Invite email not sent: the Email Sending daily quota is used up.');
      return new ApiFailure(429, 'rate_limited', 'Orbit has sent all the email it can for today. Share the invite link instead.');
    default:
      console.error(`Invite email failed: ${label} ${detail}`);
      return new ApiFailure(502, 'email_failed', 'We could not send the invite email. Share the invite link instead.');
  }
}

export async function emailInvite(env: Env, user: User, req: InviteEmailRequest): Promise<InviteEmailResult> {
  await spendRateLimit(env, user);
  const invite = await verifyInvite(env, user, req);

  const link = inviteLink(env.APP_ORIGIN, req.token);
  const message: ComposedEmail = composeInviteEmail({
    workspaceName: invite.workspaceName,
    workspaceColor: invite.workspaceColor,
    inviterName: invite.inviterName || user.email?.split('@')[0] || '',
    role: invite.role,
    link,
    expiresAt: invite.expiresAt,
  });

  const sender = parseSender(env.EMAIL_FROM);
  if (!env.EMAIL || !sender) {
    // The link is a credential and the address is personal data, so both reach the log only on a
    // developer's machine, where they are what makes invites testable without email.
    console.log('Invite email not sent: set EMAIL_FROM and the EMAIL binding to send it.', {
      workspaceId: req.workspaceId,
      subject: message.subject,
      ...(isLocalOrigin(env.APP_ORIGIN) ? { to: invite.email, link } : {}),
    });
    return { sent: false, reason: 'not_configured' };
  }

  try {
    const result = await env.EMAIL.send({
      to: invite.email,
      from: sender,
      // Replies reach the person who sent the invite, not a no-reply inbox.
      ...(user.email ? { replyTo: user.email } : {}),
      subject: message.subject,
      html: message.html,
      text: message.text,
    });
    return { sent: true, messageId: result.messageId };
  } catch (error) {
    const failure = deliveryFailure(error);
    if (failure === 'not_configured') return { sent: false, reason: 'not_configured' };
    throw failure;
  }
}
