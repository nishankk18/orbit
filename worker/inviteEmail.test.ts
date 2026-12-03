import { describe, expect, it } from 'vitest';
import { cleanLine, composeInviteEmail, escapeHtml, expiryNote, inviteLink, parseSender, roleCopy } from './inviteEmail';

const NOW = new Date('2026-10-08T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const inDays = (days: number) => new Date(NOW.getTime() + days * DAY).toISOString();

const base = {
  workspaceName: 'Acme',
  workspaceColor: '#0ea5e9',
  inviterName: 'Alex Rivera',
  role: 'member',
  link: 'https://app.orbit.test/invite/abc123',
  expiresAt: inDays(14),
  now: NOW,
};

describe('escapeHtml', () => {
  it('escapes every character that can break out of text or an attribute', () => {
    expect(escapeHtml(`<a href="x" onclick='y'>&</a>`)).toBe('&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
    expect(escapeHtml('plain text')).toBe('plain text');
  });
});

describe('cleanLine', () => {
  const cp = (...points: number[]) => String.fromCodePoint(...points);

  it('flattens control characters and line separators into single spaces', () => {
    expect(cleanLine(`Eve${cp(13, 10)}Bcc: x@evil.test`)).toBe('Eve Bcc: x@evil.test');
    expect(cleanLine(`  a${cp(9, 9)}b  `)).toBe('a b');
    expect(cleanLine(`a${cp(0x2028)}b${cp(0x85)}c`)).toBe('a b c');
  });

  it('drops invisible characters, bidi overrides among them', () => {
    expect(cleanLine(`abc${cp(0x202e)}gpj.exe`)).toBe('abcgpj.exe');
    expect(cleanLine(`Ac${cp(0x200b)}me${cp(0x2060)}${cp(0xfeff)}`)).toBe('Acme');
    expect(cleanLine(`${cp(0x2066)}Acme${cp(0x2069)}`)).toBe('Acme');
  });

  it('keeps the joiners that emoji, flags and some scripts are built from', () => {
    const coder = cp(0x1f469, 0x200d, 0x1f4bb);
    const scotland = cp(0x1f3f4, 0xe0067, 0xe0062, 0xe0073, 0xe0063, 0xe0074, 0xe007f);
    const persian = `${cp(0x645, 0x6cc)}${cp(0x200c)}${cp(0x62e, 0x648, 0x627, 0x647, 0x645)}`;
    expect(cleanLine(`Team ${coder}`)).toBe(`Team ${coder}`);
    expect(cleanLine(scotland)).toBe(scotland);
    expect(cleanLine(persian)).toBe(persian);
  });

  it('caps the length without splitting a character', () => {
    expect(cleanLine('x'.repeat(100), 10)).toBe(`${'x'.repeat(9)}…`);
    expect(Array.from(cleanLine('😀'.repeat(20), 5))).toHaveLength(5);
    const family = cp(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467);
    expect(cleanLine(family.repeat(10), 3)).toBe(`${family}${family}…`);
  });
});

describe('parseSender', () => {
  it('reads a named sender, a quoted name and a bare address', () => {
    expect(parseSender('Orbit <invites@orbit.app>')).toEqual({ email: 'invites@orbit.app', name: 'Orbit' });
    expect(parseSender('"Orbit Team" <hi@orbit.app>')).toEqual({ email: 'hi@orbit.app', name: 'Orbit Team' });
    expect(parseSender(' invites@orbit.app ')).toEqual({ email: 'invites@orbit.app', name: 'Orbit' });
    expect(parseSender('<invites@orbit.app>')).toEqual({ email: 'invites@orbit.app', name: 'Orbit' });
  });

  it('treats anything else as not configured', () => {
    expect(parseSender(undefined)).toBeNull();
    expect(parseSender('')).toBeNull();
    expect(parseSender('Orbit')).toBeNull();
    expect(parseSender('Orbit <not-an-address>')).toBeNull();
  });
});

describe('inviteLink', () => {
  it('joins the origin and token without a double slash', () => {
    expect(inviteLink('https://app.orbit.test/', 'abc')).toBe('https://app.orbit.test/invite/abc');
    expect(inviteLink('http://127.0.0.1:5173', 'abc')).toBe('http://127.0.0.1:5173/invite/abc');
  });
});

describe('expiryNote', () => {
  it('describes the time left in whole days', () => {
    expect(expiryNote(inDays(14), NOW)).toBe('This invite expires in 14 days.');
    expect(expiryNote(new Date(NOW.getTime() + 14 * DAY - 1000).toISOString(), NOW)).toBe('This invite expires in 14 days.');
    expect(expiryNote(inDays(1.2), NOW)).toBe('This invite expires in 1 day.');
    expect(expiryNote(inDays(0.5), NOW)).toBe('This invite expires within a day.');
    expect(expiryNote(inDays(-1), NOW)).toBe('This invite has expired.');
  });

  it('says nothing when the expiry is unknown', () => {
    expect(expiryNote(null, NOW)).toBeNull();
    expect(expiryNote('not a date', NOW)).toBeNull();
  });
});

describe('roleCopy', () => {
  it('describes each invitable role and falls back to member', () => {
    expect(roleCopy('admin').phrase).toBe('an admin');
    expect(roleCopy('guest').phrase).toBe('a guest');
    expect(roleCopy('member').phrase).toBe('a member');
    expect(roleCopy('mystery').phrase).toBe('a member');
  });
});

describe('composeInviteEmail', () => {
  it('builds the subject, a button to the link and a plain-text twin', () => {
    const email = composeInviteEmail(base);
    expect(email.subject).toBe('Alex Rivera invited you to Acme on Orbit');
    expect(email.html).toContain('<a href="https://app.orbit.test/invite/abc123"');
    expect(email.html).toContain('Accept invite');
    expect(email.html).toContain('Alex Rivera invited you to Acme');
    expect(email.html).toContain('as a member');
    expect(email.html).toContain('This invite expires in 14 days.');
    expect(email.html).toContain('background-color:#0ea5e9');
    expect(email.html).toContain('>A</td>');
    expect(email.text).toContain('Alex Rivera invited you to Acme on Orbit.');
    expect(email.text).toContain('https://app.orbit.test/invite/abc123');
    expect(email.text).toContain('This invite expires in 14 days.');
  });

  it('escapes every interpolated value in the HTML', () => {
    const email = composeInviteEmail({
      ...base,
      workspaceName: '<script>alert("ws")</script>',
      inviterName: `O'Brien & <b>Sons</b>`,
      link: 'https://app.orbit.test/invite/a"onmouseover="x',
    });
    expect(email.html).not.toContain('<script>');
    expect(email.html).not.toContain('<b>');
    expect(email.html).toContain('&lt;script&gt;alert(&quot;ws&quot;)&lt;/script&gt;');
    expect(email.html).toContain('O&#39;Brien &amp; &lt;b&gt;Sons&lt;/b&gt;');
    expect(email.html).toContain('href="https://app.orbit.test/invite/a&quot;onmouseover=&quot;x"');
    expect(email.html).toContain('<title>O&#39;Brien &amp; &lt;b&gt;Sons&lt;/b&gt; invited you to &lt;script&gt;');
    expect(email.html).toContain('>&lt;</td>');
    // The plain-text body and subject are not HTML: they keep the characters, minus line breaks.
    expect(email.text).toContain(`O'Brien & <b>Sons</b> invited you to <script>alert("ws")</script> on Orbit.`);
  });

  it('ignores a colour that is not a hex value', () => {
    const email = composeInviteEmail({ ...base, workspaceColor: 'red;background:url(https://evil.test)' });
    expect(email.html).not.toContain('evil.test');
    expect(email.html).toContain('background-color:#6366f1');
  });

  it('keeps names on one line so they cannot add headers or lines', () => {
    const email = composeInviteEmail({ ...base, inviterName: 'Eve\r\nBcc: victim@example.com', workspaceName: 'Acme\n\nClick here: https://evil.test' });
    expect(email.subject).not.toMatch(/[\r\n]/);
    expect(email.subject).toBe('Eve Bcc: victim@example.com invited you to Acme Click here: https://evil.test on Orbit');
    expect(email.text.split('\n')[0]).toBe('Eve Bcc: victim@example.com invited you to Acme Click here: https://evil.test on Orbit.');
  });

  it('falls back for empty names and leaves the expiry out when unknown', () => {
    const email = composeInviteEmail({ ...base, inviterName: '  ', workspaceName: '', expiresAt: null });
    expect(email.subject).toBe('A teammate invited you to a workspace on Orbit');
    expect(email.text).not.toContain('expires');
  });

  it('carries a dark palette for clients that ask for one', () => {
    const email = composeInviteEmail(base);
    expect(email.html).toContain('<meta name="color-scheme" content="light dark">');
    expect(email.html).toContain('@media (prefers-color-scheme: dark)');
    expect(email.html).toContain('.o-card { background-color: #18181b !important;');
    expect(email.html).toContain('class="o-card"');
    expect(email.html).toContain('class="o-ink"');
  });

  it('puts a whole emoji in the workspace badge', () => {
    const flag = String.fromCodePoint(0x1f1eb, 0x1f1f7);
    expect(composeInviteEmail({ ...base, workspaceName: `${flag} Paris` }).html).toContain(`>${flag}</td>`);
  });

  it('describes guests and admins', () => {
    expect(composeInviteEmail({ ...base, role: 'guest' }).text).toContain("You'll join as a guest. Guests see only the spaces");
    expect(composeInviteEmail({ ...base, role: 'admin' }).html).toContain('as an admin');
  });
});
