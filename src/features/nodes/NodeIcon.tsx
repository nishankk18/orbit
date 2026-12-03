import {
  Box,
  Briefcase,
  Bug,
  Code,
  FileText,
  Folder,
  FolderOpen,
  Globe,
  Heart,
  Lock,
  Megaphone,
  Orbit,
  Rocket,
  Star,
  Target,
  Zap,
  type LucideIcon,
} from 'lucide-react';

import { cn } from '../../lib/cn';
import type { OrbitNode } from '../../lib/types';

export const SPACE_ICONS: Record<string, LucideIcon> = {
  orbit: Orbit,
  rocket: Rocket,
  megaphone: Megaphone,
  code: Code,
  briefcase: Briefcase,
  target: Target,
  heart: Heart,
  globe: Globe,
  box: Box,
  star: Star,
  zap: Zap,
  bug: Bug,
  lock: Lock,
};

export function NodeIcon({ node, open, size = 'md' }: { node: Pick<OrbitNode, 'kind' | 'name' | 'color' | 'icon'>; open?: boolean; size?: 'sm' | 'md' }) {
  const px = size === 'sm' ? 14 : 16;
  if (node.kind === 'space') {
    const Icon = node.icon ? SPACE_ICONS[node.icon] : undefined;
    return (
      <span
        className={cn('inline-flex shrink-0 items-center justify-center rounded-[5px] font-semibold text-white', size === 'sm' ? 'size-4 text-[9px]' : 'size-[18px] text-[10px]')}
        style={{ background: node.color ?? '#6366f1' }}
      >
        {Icon ? <Icon size={px - 5} strokeWidth={2.5} /> : node.name.slice(0, 1).toUpperCase()}
      </span>
    );
  }
  if (node.kind === 'doc') {
    return <FileText size={px} className="shrink-0" style={{ color: node.color ?? 'var(--ink-3)' }} />;
  }
  if (node.kind === 'folder') {
    const Icon = open ? FolderOpen : Folder;
    return <Icon size={px} className="shrink-0" style={{ color: node.color ?? 'var(--ink-3)' }} />;
  }
  return (
    <span className="inline-flex size-4 shrink-0 items-center justify-center">
      <span className="size-2 rounded-full" style={{ background: node.color ?? 'var(--ink-4)' }} />
    </span>
  );
}
