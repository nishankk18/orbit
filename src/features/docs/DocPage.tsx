/**
 * A doc: its page tree on the left and the open page on the right. Pages autosave a moment after
 * you stop typing, against the version they were loaded at (see data/docs). Someone else's save
 * shows a "reload" bar rather than changing the text under your cursor.
 */
import { ChevronRight, FileText, Lock, MoreHorizontal, PanelLeft, Plus, Share2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { createPage, usePages } from '../../data/docs';
import { pathOf, useTree, useWs } from '../../data/workspace';
import { cn } from '../../lib/cn';
import { useUi } from '../../stores/ui';
import { Button } from '../../ui/Button';
import { EmptyState, Spinner } from '../../ui/misc';
import { useFieldEnv } from '../fields/env';
import { NodeIcon } from '../nodes/NodeIcon';
import { NodeMenu } from '../nodes/NodeMenu';
import { useNodeDialogs } from '../nodes/dialogs';
import { PageEditor } from './PageEditor';
import { PageTreeView } from './PageTree';
import { buildPageTree, rankAtEnd } from './tree';

export default function DocPage({ nodeId }: { nodeId: string }) {
  const { workspace } = useWs();
  const env = useFieldEnv();
  const tree = useTree(workspace.id);
  const node = tree.byId.get(nodeId)!;
  const sidebarCollapsed = useUi((s) => s.sidebarCollapsed);
  const show = useNodeDialogs((s) => s.show);
  const canEdit = env.perm(nodeId) >= 3;
  const pagesQ = usePages(workspace.id, nodeId);
  const pageTree = useMemo(() => buildPageTree(pagesQ.data ?? []), [pagesQ.data]);
  const [params, setParams] = useSearchParams();
  const [treeOpen, setTreeOpen] = useState(false);

  const wanted = params.get('page');
  const selected = (wanted && pageTree.byId.get(wanted)) || pageTree.order[0] || null;

  const select = (id: string) => {
    setParams(
      (p) => {
        p.set('page', id);
        return p;
      },
      { replace: true },
    );
    setTreeOpen(false);
  };

  useEffect(() => {
    document.title = `${selected?.title || node.name} · ${workspace.name}`;
  }, [selected?.title, node.name, workspace.name]);

  const addPage = async (parent: string | null) => {
    const id = await createPage(workspace.id, nodeId, { parent_page_id: parent, rank: rankAtEnd(pageTree, parent) });
    if (id) select(id);
    return id;
  };

  const path = pathOf(tree, nodeId).slice(0, -1);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className={cn('flex items-center gap-2 pt-3 pr-3 pb-2 pl-12 md:pr-4', !sidebarCollapsed && 'md:pl-4')}>
        <div className="flex shrink-0 items-center gap-1 text-[13px] text-ink-3 sm:min-w-0 sm:shrink">
          {path.map((p) => (
            <span key={p.id} className="flex shrink-0 items-center gap-1 sm:min-w-0 sm:shrink">
              <Link to={`/w/${workspace.slug}/n/${p.id}`} className="flex min-w-0 items-center gap-1.5 rounded px-1 hover:bg-hover hover:text-ink">
                <span className="flex shrink-0" aria-hidden>
                  <NodeIcon node={p} size="sm" />
                </span>
                {/* Named by its text, which a phone hides visually but keeps for screen readers. */}
                <span className="truncate max-sm:sr-only">{p.name}</span>
              </Link>
              <ChevronRight size={13} className="shrink-0 text-ink-4" />
            </span>
          ))}
        </div>
        <NodeIcon node={node} />
        <h1 className="min-w-0 truncate text-lg font-semibold tracking-tight">{node.name}</h1>
        {node.is_private && <Lock size={13} className="shrink-0 text-ink-4" />}
        <div className="flex-1" />
        <button
          className="flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-line px-2 text-[13px] text-ink-2 hover:bg-hover md:hidden"
          aria-expanded={treeOpen}
          aria-controls="doc-pages"
          onClick={() => setTreeOpen((o) => !o)}
        >
          <PanelLeft size={13} /> Pages
        </button>
        <button aria-label="Share" className="flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-line px-2 text-[13px] text-ink-2 hover:bg-hover" onClick={() => show({ type: 'share', nodeId })}>
          <Share2 size={13} /> <span className="hidden sm:inline">Share</span>
        </button>
        <NodeMenu node={node}>
          <button aria-label="More" className="rounded-md p-1.5 text-ink-3 hover:bg-hover hover:text-ink">
            <MoreHorizontal size={16} />
          </button>
        </NodeMenu>
      </header>

      <div className="relative flex min-h-0 flex-1 border-t border-line">
        <aside
          id="doc-pages"
          aria-label="Pages"
          className={cn(
            'z-20 flex-col overflow-y-auto border-line bg-panel p-2 md:static md:flex md:w-60 md:shrink-0 md:border-r md:shadow-none',
            treeOpen ? 'absolute inset-x-0 top-0 flex max-h-[70%] border-b shadow-pop' : 'hidden',
          )}
        >
          {pagesQ.isLoading ? (
            <div className="space-y-1.5 p-1">
              {[70, 55, 62].map((w) => (
                <div key={w} className="h-4 animate-pulse rounded bg-muted" style={{ width: `${w}%` }} />
              ))}
            </div>
          ) : (
            <PageTreeView ws={workspace.id} nodeId={nodeId} tree={pageTree} selectedId={selected?.id ?? null} canEdit={canEdit} onSelect={select} onAdd={addPage} />
          )}
        </aside>

        <main className="min-w-0 flex-1 overflow-y-auto">
          {pagesQ.isLoading ? (
            <div className="flex h-40 items-center justify-center">
              <Spinner />
            </div>
          ) : pagesQ.isError ? (
            <EmptyState icon={<FileText size={20} />} title="This doc could not be loaded" action={<Button onClick={() => void pagesQ.refetch()}>Try again</Button>}>
              Check your connection and try again.
            </EmptyState>
          ) : selected ? (
            <PageEditor key={selected.id} ws={workspace.id} pageId={selected.id} canEdit={canEdit} />
          ) : (
            <EmptyState
              icon={<FileText size={20} />}
              title="This doc has no pages"
              action={
                canEdit ? (
                  <Button variant="primary" icon={<Plus size={14} />} onClick={() => void addPage(null)}>
                    Add a page
                  </Button>
                ) : undefined
              }
            >
              {canEdit ? 'Pages hold your notes, specs and plans.' : 'Nothing has been written here yet.'}
            </EmptyState>
          )}
        </main>
      </div>
    </div>
  );
}
