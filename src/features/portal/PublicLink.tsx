/**
 * "Public link" in the share dialog: a read-only page anyone with the link can open without
 * signing in. Only a hash of the token is stored, so the link is shown once, right after it is
 * made; "New link" replaces it (and stops the old one working).
 */
import { Check, Copy, Link2, RefreshCw } from 'lucide-react';
import { useId, useState } from 'react';
import { toast } from 'sonner';

import { useNow } from '../../data/engine';
import { createShareLink, updateShareLink, useShareLink, type ShareLink } from '../../data/portal';
import type { OrbitNode } from '../../lib/types';
import { Button } from '../../ui/Button';
import { Switch } from '../../ui/misc';

const EXPIRY = [
  { value: 'never', label: 'Never expires' },
  { value: '7', label: 'Expires in 7 days' },
  { value: '30', label: 'Expires in 30 days' },
  { value: '90', label: 'Expires in 90 days' },
] as const;

export function expiryFrom(choice: string, now = Date.now()): string | null {
  const days = Number(choice);
  return Number.isFinite(days) && days > 0 ? new Date(now + days * 86_400_000).toISOString() : null;
}

const longDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

const selectClass = 'h-8 min-w-0 flex-1 rounded-lg border border-line bg-panel px-2 text-[13px]';

export function PublicLinkSection({ node }: { node: OrbitNode }) {
  const query = useShareLink(node.id);
  const link = query.data ?? null;
  const [expiry, setExpiry] = useState('never');
  const [comments, setComments] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const commentsId = useId();

  async function create(replacing: ShareLink | null) {
    setBusy(true);
    try {
      // A replacement keeps the old link's settings (an expiry already past becomes "never").
      const keep = replacing?.expires_at && new Date(replacing.expires_at) > new Date() ? replacing.expires_at : null;
      const created = await createShareLink(node.id, replacing ? keep : expiryFrom(expiry), replacing ? replacing.show_comments : comments);
      setUrl(created);
      setCopied(false);
    } catch {
      // createShareLink already explained the problem.
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toast.success('Link copied');
    } catch {
      toast.error('Could not copy. Select the link and copy it yourself.');
    }
  }

  function revoke() {
    if (!link) return;
    setUrl(null);
    void updateShareLink(link, { revoked_at: new Date().toISOString() }).then(() => toast.success('Public link turned off'), () => undefined);
  }

  const now = useNow();
  const expired = !!link?.expires_at && new Date(link.expires_at) <= now;
  const expiryOptions = link?.expires_at ? [{ value: 'current', label: `${expired ? 'Expired' : 'Expires'} ${longDate(link.expires_at)}` }, ...EXPIRY] : EXPIRY;

  return (
    <section aria-labelledby={`${commentsId}-title`} className="border-t border-line pt-4" data-testid="public-link">
      <div className="mb-1 flex items-center gap-2">
        <Link2 size={14} className="text-ink-3" aria-hidden />
        <h3 id={`${commentsId}-title`} className="text-[13px] font-medium">
          Public link
        </h3>
        {link && (expired ? <span className="rounded bg-warn-soft px-1.5 py-0.5 text-[11px] font-medium text-warn">Expired</span> : <span className="rounded bg-ok-soft px-1.5 py-0.5 text-[11px] font-medium text-ok">On</span>)}
      </div>
      <p className="mb-3 text-xs text-ink-3">Anyone with the link can see this {node.kind}’s tasks without signing in. They can’t change anything.</p>

      {query.isPending ? (
        <div className="h-8 animate-pulse rounded-lg bg-muted" aria-busy="true" aria-label="Loading public link" />
      ) : query.isError ? (
        <p className="text-xs text-danger">
          Could not load the public link.{' '}
          <button className="text-accent-ink hover:underline" onClick={() => void query.refetch()}>
            Try again
          </button>
        </p>
      ) : (
        <div className="space-y-3">
          {url && (
            <div>
              <div className="flex gap-2">
                <input readOnly aria-label="Public link" value={url} onFocus={(e) => e.currentTarget.select()} className="h-8 min-w-0 flex-1 truncate rounded-lg border border-line bg-subtle px-2 font-mono text-[11px] text-ink-2" />
                <Button variant="primary" icon={copied ? <Check size={14} /> : <Copy size={14} />} onClick={() => void copy()}>
                  {copied ? 'Copied' : 'Copy'}
                </Button>
              </div>
              <p className="mt-1 text-xs text-ink-3">Copy it now: for security, Orbit shows each link only once.</p>
            </div>
          )}

          {link && !url && (
            <p className="text-xs text-ink-3">
              Created {longDate(link.created_at)}. Lost the link? Make a new one; the old one stops working.
            </p>
          )}

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <select
              aria-label="Link expiry"
              className={selectClass}
              value={link ? (link.expires_at ? 'current' : 'never') : expiry}
              onChange={(e) => {
                if (!link) return setExpiry(e.target.value);
                if (e.target.value !== 'current') void updateShareLink(link, { expires_at: expiryFrom(e.target.value) });
              }}
            >
              {expiryOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <div className="flex items-center gap-2 text-[13px] text-ink-2">
              <Switch checked={link ? link.show_comments : comments} label="Show comments" onChange={(v) => (link ? void updateShareLink(link, { show_comments: v }) : setComments(v))} />
              <span aria-hidden>Show comments</span>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {link ? (
              <>
                <Button size="sm" icon={<RefreshCw size={13} />} loading={busy} onClick={() => void create(link)}>
                  New link
                </Button>
                <Button size="sm" variant="ghost" className="text-danger hover:text-danger" onClick={revoke}>
                  Turn off link
                </Button>
              </>
            ) : (
              <Button size="sm" variant="primary" icon={<Link2 size={13} />} loading={busy} onClick={() => void create(null)}>
                Create public link
              </Button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
