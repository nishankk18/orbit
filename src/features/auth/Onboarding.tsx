import { Check, Plus, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';

import { useViewerTz } from '../../data/engine';
import { queryClient } from '../../data/queryClient';
import { useMyProfile, useUserId } from '../../data/session';
import { createInvite } from '../../data/structure';
import { errorMessage } from '../../lib/errors';
import { cn } from '../../lib/cn';
import { supabase } from '../../lib/supabase';
import { Button } from '../../ui/Button';
import { Input, Label } from '../../ui/Input';
import { Switch } from '../../ui/misc';
import { AuthLayout } from './AuthLayout';
import { rememberWorkspace } from './guards';
import { instantiateTemplate, addSampleProject } from '../../data/templates';
import { GALLERY, galleryPayload, type GalleryId } from '../templates/gallery';

const STARTERS: { id: GalleryId | 'blank'; name: string; description: string; emoji: string }[] = [
  ...GALLERY,
  { id: 'blank', name: 'Start from scratch', description: 'One space and one list. Build the rest yourself.', emoji: '✨' },
];

export default function Onboarding() {
  const navigate = useNavigate();
  const profile = useMyProfile();
  const uid = useUserId();
  const { tz } = useViewerTz();
  const [step, setStep] = useState<'workspace' | 'invite'>('workspace');
  const [name, setName] = useState('');
  const [template, setTemplate] = useState<GalleryId | 'blank'>('projects');
  const [withSample, setWithSample] = useState(false);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<{ workspace_id: string; slug: string } | null>(null);
  const [emails, setEmails] = useState<string[]>(['']);
  const [links, setLinks] = useState<{ email: string; link: string; emailed: boolean }[]>([]);

  const firstName = profile.data?.display_name.split(' ')[0];

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc('create_workspace', { p_name: name.trim() });
      if (error) throw error;
      const result = data as unknown as { workspace_id: string; slug: string; space_id: string; list_id: string };
      if (template !== 'blank') {
        try {
          await instantiateTemplate(result.workspace_id, { payload: galleryPayload(template, 'space'), parentId: null, rank: 'a1', tz });
          // The template replaces the empty starter space create_workspace made.
          const trashed = await supabase.rpc('trash_nodes', { p_ids: [result.space_id] });
          if (trashed.error) throw trashed.error;
          const purged = await supabase.rpc('purge_batch', { p_batch: trashed.data as unknown as string });
          if (purged.error) throw purged.error;
        } catch (err) {
          toast.error(`Your workspace is ready, but the template did not finish: ${errorMessage(err)}`);
        }
      }
      if (withSample) {
        try {
          await addSampleProject(result.workspace_id, uid!, tz, 'a1');
        } catch (err) {
          toast.error(`Your workspace is ready, but the sample project could not be added: ${errorMessage(err)}`);
        }
      }
      await queryClient.invalidateQueries({ queryKey: ['workspaces'] });
      setCreated({ workspace_id: result.workspace_id, slug: result.slug });
      rememberWorkspace(result.slug);
      setStep('invite');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function invite(e: FormEvent) {
    e.preventDefault();
    if (!created) return;
    const list = emails.map((x) => x.trim()).filter(Boolean);
    if (!list.length) return finish();
    setBusy(true);
    const made: { email: string; link: string; emailed: boolean }[] = [];
    for (const email of list) {
      try {
        const invite = await createInvite(created.workspace_id, email, 'member', [], { silent: true });
        const delivery = await invite.emailed;
        made.push({ email, link: `${window.location.origin}/invite/${invite.token}`, emailed: delivery.status === 'sent' });
      } catch (error) {
        toast.error(`${email}: ${errorMessage(error)}`);
      }
    }
    setLinks(made);
    setBusy(false);
  }

  function finish() {
    navigate(`/w/${created!.slug}/home`, { replace: true });
  }

  if (step === 'invite' && created) {
    return (
      <AuthLayout title="Invite your team" subtitle="Orbit is better together. You can always do this later from Settings → Members.">
        {links.length ? (
          <div className="space-y-3">
            <p className="text-[13px] text-ink-2">Invites created. Anyone not emailed can join with their link:</p>
            {links.map((l) => (
              <div key={l.email} className="rounded-lg border border-line p-2">
                <div className="flex items-center justify-between text-xs font-medium">
                  {l.email}
                  <span className={l.emailed ? 'text-ok' : 'text-ink-4'}>{l.emailed ? 'Emailed' : 'Not emailed'}</span>
                </div>
                <button className="mt-1 w-full truncate text-left font-mono text-[11px] text-accent-ink hover:underline" onClick={() => { void navigator.clipboard.writeText(l.link); toast.success('Link copied'); }}>
                  {l.link}
                </button>
              </div>
            ))}
            <Button variant="primary" className="w-full" onClick={finish}>
              Go to my workspace
            </Button>
          </div>
        ) : (
          <form onSubmit={invite} className="space-y-2">
            {emails.map((value, i) => (
              <div key={i} className="flex gap-2">
                <Input type="email" placeholder="teammate@company.com" value={value} autoFocus={i === 0} onChange={(e) => setEmails(emails.map((x, j) => (j === i ? e.target.value : x)))} />
                {emails.length > 1 && (
                  <button type="button" aria-label="Remove" className="rounded-md px-1.5 text-ink-3 hover:bg-hover" onClick={() => setEmails(emails.filter((_, j) => j !== i))}>
                    <X size={14} />
                  </button>
                )}
              </div>
            ))}
            <button type="button" className="flex items-center gap-1 text-xs text-ink-3 hover:text-ink" onClick={() => setEmails([...emails, ''])}>
              <Plus size={12} /> Add another
            </button>
            <div className="flex gap-2 pt-2">
              <Button variant="ghost" className="flex-1" onClick={finish}>
                Skip for now
              </Button>
              <Button type="submit" variant="primary" className="flex-1" loading={busy}>
                Send invites
              </Button>
            </div>
          </form>
        )}
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title={firstName ? `Welcome, ${firstName}` : 'Welcome to Orbit'} subtitle="Let's set up your workspace. It takes ten seconds.">
      <form onSubmit={create} className="space-y-4">
        <div>
          <Label>Workspace name</Label>
          <Input required autoFocus maxLength={80} placeholder="Acme Inc" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <Label>Start with</Label>
          <div className="space-y-1.5">
            {STARTERS.map((t) => (
              <button
                type="button"
                key={t.id}
                onClick={() => setTemplate(t.id)}
                className={cn(
                  'flex w-full items-start gap-3 rounded-xl border p-2.5 text-left transition-colors',
                  template === t.id ? 'border-accent bg-accent-soft' : 'border-line hover:bg-hover',
                )}
              >
                <span className="text-lg leading-none">{t.emoji}</span>
                <span className="flex-1">
                  <span className="block text-[13px] font-medium">{t.name}</span>
                  <span className="block text-xs text-ink-3">{t.description}</span>
                </span>
                {template === t.id && <Check size={16} className="mt-0.5 text-accent" />}
              </button>
            ))}
          </div>
        </div>
        <label className="flex items-center justify-between gap-3 rounded-xl border border-line p-3">
          <span>
            <span className="block text-[13px] font-medium">Add a sample project</span>
            <span className="block text-xs text-ink-3">A small website relaunch with dated tasks to explore. Remove it any time.</span>
          </span>
          <Switch checked={withSample} onChange={setWithSample} label="Add a sample project" />
        </label>
        <Button type="submit" variant="primary" className="w-full" loading={busy} disabled={!name.trim()}>
          Create workspace
        </Button>
      </form>
    </AuthLayout>
  );
}
