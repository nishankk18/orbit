/**
 * The invite email itself: pure functions, no bindings, so the copy and the escaping are tested
 * on their own. Every value that came from a user (workspace and inviter names) is cleaned of
 * control characters and HTML-escaped before it lands in the markup; the link is built from a
 * token the route already restricted to URL-safe characters, and escaped anyway.
 */

export type InviteRole = 'owner' | 'admin' | 'member' | 'guest';

export type InviteEmailInput = {
  workspaceName: string;
  /** The workspace's colour, used for its initial badge. Anything but a hex colour is ignored. */
  workspaceColor?: string | null;
  inviterName: string;
  role: string;
  link: string;
  /** ISO timestamp; omitted from the copy when unknown. */
  expiresAt?: string | null;
  now?: Date;
};

export type ComposedEmail = { subject: string; html: string; text: string };

export const BRAND = '#5b5bd6';
export const DEFAULT_BADGE = '#6366f1';
const DAY_MS = 24 * 60 * 60 * 1000;
/** The app's own dark tokens (src/index.css .dark), so the email reads like Orbit at night too. */
export const DARK = { bg: '#111113', card: '#18181b', line: '#2a2a30', ink: '#ececf0', ink2: '#b6b6c0', ink3: '#85858f', link: '#b9b9ff' };
export const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

/** Line breaks and other controls: CR/LF would let a name split a header or forge a line of text. */
const CONTROLS = /[\p{Cc}\p{Zl}\p{Zp}]+/gu;
/**
 * Invisible format characters, bidi overrides among them (they make `abc\u202Egpj.exe` read as
 * `abcexe.jpg`). Joiners and tag characters stay: emoji sequences, flags and scripts such as
 * Persian are built from them.
 */
const INVISIBLE = /(?!\u200C|\u200D|[\u{E0020}-\u{E007F}])\p{Cf}/gu;

let segmenter: Intl.Segmenter | null | undefined;
/** User-perceived characters, so capping a name never splits an emoji or an accented letter. */
export function graphemes(value: string): string[] {
  if (segmenter === undefined) segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
  return segmenter ? Array.from(segmenter.segment(value), (s) => s.segment) : Array.from(value);
}

/** One line of plain text, safe for a subject and a text body: no controls, no hidden characters, capped. */
export function cleanLine(value: string, max = 80): string {
  const line = value.replace(CONTROLS, ' ').replace(INVISIBLE, '').replace(/\s+/g, ' ').trim();
  const chars = graphemes(line);
  return chars.length > max ? `${chars.slice(0, max - 1).join('').trimEnd()}…` : line;
}

/** `Orbit <invites@x.com>`, `"Orbit" <invites@x.com>` or a bare address. Null when unusable. */
export function parseSender(value: string | undefined | null): { email: string; name: string } | null {
  const raw = value?.trim();
  if (!raw) return null;
  const named = /^"?([^"<>]*?)"?\s*<\s*([^<>\s]+@[^<>\s]+\.[^<>\s]+)\s*>$/.exec(raw);
  if (named) return { email: named[2], name: cleanLine(named[1]) || 'Orbit' };
  if (/^[^<>\s@]+@[^<>\s@]+\.[^<>\s@]+$/.test(raw)) return { email: raw, name: 'Orbit' };
  return null;
}

export function inviteLink(origin: string, token: string): string {
  return `${origin.replace(/\/+$/, '')}/invite/${encodeURIComponent(token)}`;
}

const ROLES: Record<string, { phrase: string; detail: string }> = {
  admin: { phrase: 'an admin', detail: 'Admins manage members, settings and everything in the workspace.' },
  member: { phrase: 'a member', detail: 'Members create, plan and track work across the workspace.' },
  guest: { phrase: 'a guest', detail: 'Guests see only the spaces, folders and lists shared with them.' },
};

export function roleCopy(role: string): { phrase: string; detail: string } {
  return ROLES[role] ?? ROLES.member;
}

/** Relative, because the recipient's time zone is unknown and "in 14 days" reads right anywhere. */
export function expiryNote(expiresAt: string | null | undefined, now = new Date()): string | null {
  if (!expiresAt) return null;
  const ms = Date.parse(expiresAt) - now.getTime();
  if (Number.isNaN(ms)) return null;
  if (ms <= 0) return 'This invite has expired.';
  if (ms < DAY_MS) return 'This invite expires within a day.';
  const days = Math.round(ms / DAY_MS);
  return `This invite expires in ${days} day${days === 1 ? '' : 's'}.`;
}

export function composeInviteEmail(input: InviteEmailInput): ComposedEmail {
  const workspace = cleanLine(input.workspaceName) || 'a workspace';
  const inviter = cleanLine(input.inviterName) || 'A teammate';
  const role = roleCopy(input.role);
  const expiry = expiryNote(input.expiresAt, input.now);
  const subject = cleanLine(`${inviter} invited you to ${workspace} on Orbit`, 200);

  const text = [
    `${inviter} invited you to ${workspace} on Orbit.`,
    '',
    `You'll join as ${role.phrase}. ${role.detail}`,
    '',
    'Accept the invite:',
    input.link,
    '',
    ...(expiry ? [expiry] : []),
    "If you weren't expecting this, you can ignore this email.",
    '',
    '-- Orbit',
  ].join('\n');

  const e = {
    workspace: escapeHtml(workspace),
    inviter: escapeHtml(inviter),
    link: escapeHtml(input.link),
    subject: escapeHtml(subject),
    initial: escapeHtml(graphemes(workspace)[0]?.toUpperCase() ?? 'O'),
    badge: /^#[0-9a-f]{6}$|^#[0-9a-f]{3}$/i.test(input.workspaceColor ?? '') ? input.workspaceColor! : DEFAULT_BADGE,
    phrase: escapeHtml(role.phrase),
    detail: escapeHtml(role.detail),
    expiry: expiry ? `${escapeHtml(expiry)} ` : '',
  };

  // Table layout with inline styles: the only markup that renders the same in Gmail, Outlook and
  // Apple Mail. The preheader is the grey preview line inboxes show next to the subject. Clients
  // that honour prefers-color-scheme (Apple Mail, Outlook) get the dark palette from the classes;
  // the rest keep the light one, or invert it themselves (Gmail apps).
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${e.subject}</title>
<style>
:root { color-scheme: light dark; supported-color-schemes: light dark; }
@media (prefers-color-scheme: dark) {
  .o-bg { background-color: ${DARK.bg} !important; }
  .o-card { background-color: ${DARK.card} !important; border-color: ${DARK.line} !important; }
  .o-ink { color: ${DARK.ink} !important; }
  .o-ink2 { color: ${DARK.ink2} !important; }
  .o-ink3 { color: ${DARK.ink3} !important; }
  .o-link { color: ${DARK.link} !important; }
}
[data-ogsb] .o-bg { background-color: ${DARK.bg} !important; }
[data-ogsb] .o-card { background-color: ${DARK.card} !important; border-color: ${DARK.line} !important; }
[data-ogsc] .o-ink { color: ${DARK.ink} !important; }
[data-ogsc] .o-ink2 { color: ${DARK.ink2} !important; }
[data-ogsc] .o-ink3 { color: ${DARK.ink3} !important; }
[data-ogsc] .o-link { color: ${DARK.link} !important; }
</style>
</head>
<body class="o-bg" style="margin:0;padding:0;background-color:#f4f4f6;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">Join ${e.workspace} on Orbit as ${e.phrase}.</div>
<table role="presentation" class="o-bg" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f4f4f6;">
<tr><td align="center" style="padding:32px 16px;">
<table role="presentation" class="o-card" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:480px;background-color:#ffffff;border:1px solid #e4e4e9;border-radius:12px;">
<tr><td style="padding:32px 32px 0;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td width="40" height="40" align="center" valign="middle" bgcolor="${e.badge}" style="width:40px;height:40px;background-color:${e.badge};border-radius:10px;color:#ffffff;font:600 18px/40px ${FONT};">${e.initial}</td>
</tr></table>
<h1 class="o-ink" style="margin:20px 0 8px;font:600 20px/1.35 ${FONT};color:#18181b;">${e.inviter} invited you to ${e.workspace}</h1>
<p class="o-ink2" style="margin:0;font:400 15px/1.55 ${FONT};color:#3f3f46;">You'll join <strong class="o-ink" style="color:#18181b;">${e.workspace}</strong> on Orbit as ${e.phrase}. ${e.detail}</p>
</td></tr>
<tr><td style="padding:24px 32px 8px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td bgcolor="${BRAND}" style="border-radius:8px;background-color:${BRAND};"><a href="${e.link}" target="_blank" rel="noopener" style="display:inline-block;padding:12px 22px;font:600 14px/1.2 ${FONT};color:#ffffff;text-decoration:none;border-radius:8px;">Accept invite</a></td>
</tr></table>
</td></tr>
<tr><td style="padding:16px 32px 32px;">
<p class="o-ink3" style="margin:0 0 12px;font:400 13px/1.5 ${FONT};color:#52525b;">Or paste this link into your browser:<br><a class="o-link" href="${e.link}" target="_blank" rel="noopener" style="color:${BRAND};word-break:break-all;">${e.link}</a></p>
<p class="o-ink3" style="margin:0;font:400 13px/1.5 ${FONT};color:#71717a;">${e.expiry}If you weren't expecting this, you can ignore this email.</p>
</td></tr>
</table>
<p class="o-ink3" style="margin:16px 0 0;font:400 12px/1.5 ${FONT};color:#6b6b76;">Orbit: plan, track and ship work together.</p>
</td></tr>
</table>
</body>
</html>`;

  return { subject, html, text };
}
