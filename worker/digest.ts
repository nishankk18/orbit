/**
 * The daily email digest. The hourly Cron Trigger calls runDigest(): the database picks the people
 * for whom it is now 8am (digest on, not yet sent today) and hands back what to tell them, and each
 * gets one email per workspace. The Worker has no service-role key, so it proves itself with
 * DIGEST_KEY to the one RPC that serves this (public.digest_batch). Unsubscribe links carry a token
 * the database signed; /api/digest/unsubscribe turns the digest off without signing in (GET asks to
 * confirm, so link scanners that open it change nothing; POST, from that page or a mail client's
 * RFC 8058 one-click button, unsubscribes).
 */
import type { Env } from './http';
import { BRAND, cleanLine, DARK, DEFAULT_BADGE, escapeHtml, FONT, graphemes, parseSender, type ComposedEmail } from './inviteEmail';

type Section<T> = { items: T[]; total: number };
type TaskItem = { ref: string; title: string; due_at: string; due_all_day: boolean };
type MentionItem = { ref: string; title: string; kind: string; actor: string; excerpt: string };
type AssignedItem = { ref: string; title: string; actor: string };

export type DigestItem = {
  email: string;
  name: string;
  timezone: string;
  today: string;
  workspace: { name: string; slug: string; color: string | null };
  unsubscribe: string;
  mentions: Section<MentionItem>;
  due_today: Section<TaskItem>;
  overdue: Section<TaskItem>;
  assigned: Section<AssignedItem>;
};

type Batch = { items: DigestItem[]; more: boolean };

const BATCH_SIZE = 100;
/** 2,000 people an hour; anyone left over is picked up by the next run while it is still 8am there. */
const MAX_BATCHES = 20;

const TOKEN = /^[0-9a-f-]{36}\.[0-9a-f-]{36}\.[0-9a-f]{64}$/;

// ---------------------------------------------------------------------------------------------
// Database, as anon (the publishable key alone): only the two digest RPCs answer it
// ---------------------------------------------------------------------------------------------

async function rpc<T>(env: Env, fn: string, args: Record<string, unknown>): Promise<T> {
  const response = await fetch(`${env.SUPABASE_URL.replace(/\/+$/, '')}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error(`${fn} answered ${response.status}`);
  return (await response.json()) as T;
}

// ---------------------------------------------------------------------------------------------
// The email
// ---------------------------------------------------------------------------------------------

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function taskLink(origin: string, slug: string, ref: string): string {
  return `${origin}/w/${encodeURIComponent(slug)}/t/${encodeURIComponent(ref)}`;
}

export function unsubscribeLink(origin: string, token: string): string {
  return `${origin}/api/digest/unsubscribe?token=${encodeURIComponent(token)}`;
}

/** "3:00 PM" for a timed task due today, "Nov 12" for an overdue one; nothing for all-day today. */
function dueNote(t: TaskItem, overdue: boolean, tz: string): string {
  const at = new Date(t.due_at);
  if (Number.isNaN(at.getTime())) return '';
  try {
    if (overdue) return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: t.due_all_day ? 'UTC' : tz }).format(at);
    return t.due_all_day ? '' : new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz }).format(at);
  } catch {
    return '';
  }
}

type Line = { ref: string; title: string; href: string; note: string; quote?: string };

export function composeDigestEmail(item: DigestItem, appOrigin: string): ComposedEmail {
  const origin = appOrigin.replace(/\/+$/, '');
  const workspace = cleanLine(item.workspace.name) || 'your workspace';
  const name = cleanLine(item.name, 40);
  const tz = item.timezone || 'UTC';
  const link = (ref: string) => taskLink(origin, item.workspace.slug, ref);
  const inbox = `${origin}/w/${encodeURIComponent(item.workspace.slug)}/inbox`;
  const settings = `${origin}/w/${encodeURIComponent(item.workspace.slug)}/settings/notifications`;
  const unsubscribe = unsubscribeLink(origin, item.unsubscribe);

  const sections: { heading: string; total: number; lines: Line[] }[] = [
    {
      heading: 'Overdue',
      total: item.overdue.total,
      lines: item.overdue.items.map((t) => ({ ref: t.ref, title: t.title, href: link(t.ref), note: `was due ${dueNote(t, true, tz)}` })),
    },
    {
      heading: 'Due today',
      total: item.due_today.total,
      lines: item.due_today.items.map((t) => ({ ref: t.ref, title: t.title, href: link(t.ref), note: dueNote(t, false, tz) })),
    },
    {
      heading: 'Mentions',
      total: item.mentions.total,
      lines: item.mentions.items.map((m) => ({
        ref: m.ref,
        title: m.title,
        href: link(m.ref),
        note: m.kind === 'comment_assigned' ? `${m.actor} assigned you a comment` : `${m.actor} mentioned you`,
        quote: m.excerpt,
      })),
    },
    {
      heading: 'Newly assigned',
      total: item.assigned.total,
      lines: item.assigned.items.map((a) => ({ ref: a.ref, title: a.title, href: link(a.ref), note: `from ${a.actor}` })),
    },
  ].filter((s) => s.total > 0);

  const summary = [
    item.overdue.total && `${item.overdue.total} overdue`,
    item.due_today.total && `${item.due_today.total} due today`,
    item.mentions.total && plural(item.mentions.total, 'mention'),
    item.assigned.total && `${item.assigned.total} newly assigned`,
  ].filter(Boolean) as string[];
  const subject = cleanLine(`${workspace} today: ${summary.join(', ')}`, 200);
  const greeting = name ? `Good morning, ${name}.` : 'Good morning.';

  const text = [
    `${greeting} Here is your day in ${workspace}.`,
    '',
    ...sections.flatMap((s) => [
      `${s.heading} (${s.total})`,
      ...s.lines.map((l) => `- ${l.ref} ${cleanLine(l.title) || 'Untitled task'}${l.note ? ` (${cleanLine(l.note)})` : ''}: ${l.href}`),
      ...(s.total > s.lines.length ? [`  and ${s.total - s.lines.length} more`] : []),
      '',
    ]),
    `Open your Inbox: ${inbox}`,
    '',
    `You get this email because the daily digest is on for ${workspace}.`,
    `Change what you get: ${settings}`,
    `Unsubscribe: ${unsubscribe}`,
    '',
    '-- Orbit',
  ].join('\n');

  const badge = /^#[0-9a-f]{6}$|^#[0-9a-f]{3}$/i.test(item.workspace.color ?? '') ? item.workspace.color! : DEFAULT_BADGE;
  const initial = escapeHtml(graphemes(workspace)[0]?.toUpperCase() ?? 'O');
  const sectionHtml = sections
    .map(
      (s) => `<tr><td style="padding:20px 32px 0;">
<h2 class="o-ink" style="margin:0 0 8px;font:600 13px/1.4 ${FONT};color:#18181b;text-transform:uppercase;letter-spacing:.04em;">${escapeHtml(s.heading)} <span class="o-ink3" style="color:#71717a;font-weight:400;">${s.total}</span></h2>
${s.lines
  .map(
    (l) => `<p style="margin:0 0 10px;font:400 14px/1.5 ${FONT};"><span class="o-ink3" style="color:#71717a;">${escapeHtml(l.ref)}</span> <a class="o-link" href="${escapeHtml(l.href)}" target="_blank" rel="noopener" style="color:${BRAND};text-decoration:none;font-weight:600;">${escapeHtml(cleanLine(l.title, 120) || 'Untitled task')}</a>${
      l.note ? ` <span class="o-ink3" style="color:#71717a;">· ${escapeHtml(cleanLine(l.note))}</span>` : ''
    }${l.quote ? `<br><span class="o-ink2" style="color:#3f3f46;">“${escapeHtml(cleanLine(l.quote, 160))}”</span>` : ''}</p>`,
  )
  .join('\n')}${s.total > s.lines.length ? `\n<p class="o-ink3" style="margin:0 0 10px;font:400 13px/1.5 ${FONT};color:#71717a;">and ${s.total - s.lines.length} more</p>` : ''}
</td></tr>`,
    )
    .join('\n');

  // The invite email's shell (worker/inviteEmail.ts): table layout, inline styles, dark palette classes.
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(subject)}</title>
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
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${escapeHtml(summary.join(' · '))}</div>
<table role="presentation" class="o-bg" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f4f4f6;">
<tr><td align="center" style="padding:32px 16px;">
<table role="presentation" class="o-card" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;background-color:#ffffff;border:1px solid #e4e4e9;border-radius:12px;">
<tr><td style="padding:32px 32px 0;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td width="40" height="40" align="center" valign="middle" bgcolor="${badge}" style="width:40px;height:40px;background-color:${badge};border-radius:10px;color:#ffffff;font:600 18px/40px ${FONT};">${initial}</td>
</tr></table>
<h1 class="o-ink" style="margin:20px 0 8px;font:600 20px/1.35 ${FONT};color:#18181b;">Your day in ${escapeHtml(workspace)}</h1>
<p class="o-ink2" style="margin:0;font:400 15px/1.55 ${FONT};color:#3f3f46;">${escapeHtml(greeting)} ${escapeHtml(summary.join(', '))}.</p>
</td></tr>
${sectionHtml}
<tr><td style="padding:16px 32px 8px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td bgcolor="${BRAND}" style="border-radius:8px;background-color:${BRAND};"><a href="${escapeHtml(inbox)}" target="_blank" rel="noopener" style="display:inline-block;padding:12px 22px;font:600 14px/1.2 ${FONT};color:#ffffff;text-decoration:none;border-radius:8px;">Open your Inbox</a></td>
</tr></table>
</td></tr>
<tr><td style="padding:16px 32px 32px;">
<p class="o-ink3" style="margin:0;font:400 13px/1.5 ${FONT};color:#71717a;">You get this email because the daily digest is on for ${escapeHtml(workspace)}. <a class="o-link" href="${escapeHtml(settings)}" target="_blank" rel="noopener" style="color:${BRAND};">Notification settings</a> · <a class="o-link" href="${escapeHtml(unsubscribe)}" target="_blank" rel="noopener" style="color:${BRAND};">Unsubscribe</a></p>
</td></tr>
</table>
<p class="o-ink3" style="margin:16px 0 0;font:400 12px/1.5 ${FONT};color:#6b6b76;">Orbit: plan, track and ship work together.</p>
</td></tr>
</table>
</body>
</html>`;

  return { subject, html, text };
}

// ---------------------------------------------------------------------------------------------
// The hourly run
// ---------------------------------------------------------------------------------------------

/** Codes that mean no further email can go out this run. */
const STOP = new Set(['E_SENDER_NOT_VERIFIED', 'E_SENDER_DOMAIN_NOT_AVAILABLE', 'E_DAILY_LIMIT_EXCEEDED', 'E_RATE_LIMIT_EXCEEDED']);

export type DigestRun = { sent: number; failed: number; skipped?: 'not_configured' };

export async function runDigest(env: Env): Promise<DigestRun> {
  const sender = parseSender(env.EMAIL_FROM);
  // Asking for a batch marks those people done for today, so only ask when mail can go out.
  if (!env.EMAIL || !sender || !env.DIGEST_KEY) {
    console.log('Digest not sent: set DIGEST_KEY, EMAIL_FROM and the EMAIL binding to send it.');
    return { sent: 0, failed: 0, skipped: 'not_configured' };
  }
  let sent = 0;
  let failed = 0;
  for (let i = 0; i < MAX_BATCHES; i++) {
    const batch = await rpc<Batch>(env, 'digest_batch', { p_key: env.DIGEST_KEY, p_limit: BATCH_SIZE });
    for (const item of batch.items) {
      const message = composeDigestEmail(item, env.APP_ORIGIN);
      try {
        await env.EMAIL.send({
          to: item.email,
          from: sender,
          subject: message.subject,
          html: message.html,
          text: message.text,
          headers: {
            'List-Unsubscribe': `<${unsubscribeLink(env.APP_ORIGIN.replace(/\/+$/, ''), item.unsubscribe)}>`,
            'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
          },
        });
        sent++;
      } catch (error) {
        failed++;
        const code = (error as { code?: unknown } | null)?.code;
        // The code only: provider messages can quote the recipient.
        console.error(`Digest email failed: ${typeof code === 'string' ? code : 'unknown'}`);
        if (typeof code === 'string' && STOP.has(code)) return { sent, failed };
      }
    }
    if (!batch.more) break;
  }
  console.log(`Digest run: ${sent} sent, ${failed} failed.`);
  return { sent, failed };
}

// ---------------------------------------------------------------------------------------------
// GET / POST /api/digest/unsubscribe?token=
// ---------------------------------------------------------------------------------------------

function page(status: number, title: string, body: string, env: Env, confirm = false): Response {
  const home = escapeHtml(env.APP_ORIGIN.replace(/\/+$/, ''));
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(title)} · Orbit</title>
<style>
body { margin: 0; padding: 48px 16px; background: #f4f4f6; color: #18181b; font: 400 15px/1.55 ${FONT}; }
main { max-width: 440px; margin: 0 auto; padding: 32px; background: #fff; border: 1px solid #e4e4e9; border-radius: 12px; }
h1 { margin: 0 0 8px; font-size: 20px; font-weight: 600; }
p { margin: 0 0 16px; color: #3f3f46; }
a { color: ${BRAND}; font-weight: 600; }
button { padding: 10px 20px; border: 0; border-radius: 8px; background: ${BRAND}; color: #fff; font: 600 14px/1.2 ${FONT}; cursor: pointer; }
@media (prefers-color-scheme: dark) {
  body { background: ${DARK.bg}; color: ${DARK.ink}; }
  main { background: ${DARK.card}; border-color: ${DARK.line}; }
  p { color: ${DARK.ink2}; }
  a { color: ${DARK.link}; }
}
</style>
</head>
<body>
<main>
<h1>${escapeHtml(title)}</h1>
<p>${escapeHtml(body)}</p>
${confirm ? '<form method="post"><button type="submit">Unsubscribe</button></form>' : `<a href="${home}">Go to Orbit</a>`}
</main>
</body>
</html>`;
  return new Response(html, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      // The URL carries the token: never send it on as a Referer.
      'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    },
  });
}

export async function digestUnsubscribe(request: Request, env: Env): Promise<Response> {
  // Link checkers probe with HEAD; only a real visit unsubscribes.
  if (request.method === 'HEAD') return new Response(null, { status: 200, headers: { 'cache-control': 'no-store' } });
  const token = new URL(request.url).searchParams.get('token') ?? '';
  const invalid = () => page(400, 'This link doesn’t work', 'The unsubscribe link is incomplete or has been changed. Turn off the digest in Settings > Notifications instead.', env);
  if (!TOKEN.test(token)) return invalid();
  if (request.method !== 'POST') {
    return page(200, 'Unsubscribe from the daily digest?', 'You’ll stop getting the daily digest email for this workspace. You can turn it back on in Settings > Notifications.', env, true);
  }
  let ok: boolean;
  try {
    ok = await rpc<boolean>(env, 'digest_unsubscribe', { p_token: token });
  } catch (error) {
    console.error('Digest unsubscribe failed:', error instanceof Error ? error.message : String(error));
    return page(503, 'Something went wrong', 'We could not unsubscribe you just now. Please try the link again in a moment.', env);
  }
  if (!ok) return invalid();
  return page(200, 'You’re unsubscribed', 'You won’t get the daily digest for this workspace any more. You can turn it back on in Settings > Notifications.', env);
}
