import { DropdownMenu, ContextMenu } from 'radix-ui';
import { Check, ChevronRight } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';

import { cn } from '../lib/cn';
import { withContainedKeys } from './layer';

export const Menu = DropdownMenu.Root;
export const MenuTrigger = DropdownMenu.Trigger;

const surface = 'z-50 min-w-[200px] overflow-hidden rounded-xl border border-line bg-panel p-1 text-[13px] text-ink shadow-pop animate-pop';
const itemBase =
  'relative flex h-8 cursor-default items-center gap-2 rounded-md px-2 outline-none select-none data-[disabled]:opacity-40 data-[highlighted]:bg-hover';

export function MenuContent({ className, align = 'start', sideOffset = 4, onKeyDown, ...rest }: ComponentProps<typeof DropdownMenu.Content>) {
  return (
    <DropdownMenu.Portal>
      <DropdownMenu.Content align={align} sideOffset={sideOffset} collisionPadding={8} className={cn(surface, className)} onKeyDown={withContainedKeys(onKeyDown)} {...rest} />
    </DropdownMenu.Portal>
  );
}

export function MenuItem({ icon, shortcut, danger, className, children, ...rest }: ComponentProps<typeof DropdownMenu.Item> & { icon?: ReactNode; shortcut?: string; danger?: boolean }) {
  return (
    <DropdownMenu.Item className={cn(itemBase, danger && 'text-danger', className)} {...rest}>
      {icon && <span className={cn('flex size-4 items-center justify-center', danger ? 'text-danger' : 'text-ink-3')}>{icon}</span>}
      <span className="flex-1 truncate">{children}</span>
      {shortcut && <span className="text-xs text-ink-4">{shortcut}</span>}
    </DropdownMenu.Item>
  );
}

export function MenuCheckItem({ checked, icon, children, ...rest }: ComponentProps<typeof DropdownMenu.CheckboxItem> & { icon?: ReactNode }) {
  return (
    <DropdownMenu.CheckboxItem checked={checked} className={itemBase} {...rest}>
      {icon && <span className="flex size-4 items-center justify-center text-ink-3">{icon}</span>}
      <span className="flex-1 truncate">{children}</span>
      <span className="flex size-4 items-center justify-center text-accent">{checked ? <Check size={14} /> : null}</span>
    </DropdownMenu.CheckboxItem>
  );
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <DropdownMenu.Label className="px-2 pt-1.5 pb-1 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">{children}</DropdownMenu.Label>;
}

export function MenuSeparator() {
  return <DropdownMenu.Separator className="my-1 h-px bg-line" />;
}

export function SubMenu({ label, icon, children }: { label: ReactNode; icon?: ReactNode; children: ReactNode }) {
  return (
    <DropdownMenu.Sub>
      <DropdownMenu.SubTrigger className={cn(itemBase, 'data-[state=open]:bg-hover')}>
        {icon && <span className="flex size-4 items-center justify-center text-ink-3">{icon}</span>}
        <span className="flex-1">{label}</span>
        <ChevronRight size={14} className="text-ink-3" />
      </DropdownMenu.SubTrigger>
      <DropdownMenu.Portal>
        <DropdownMenu.SubContent sideOffset={6} collisionPadding={8} className={surface} onKeyDown={withContainedKeys()}>
          {children}
        </DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  );
}

/** A grid of colour swatches that are real menu items, so the arrow keys and Enter reach them. */
export function MenuSwatches({ colors, value, onSelect }: { colors: readonly string[]; value?: string | null; onSelect: (color: string) => void }) {
  return (
    <div className="grid grid-cols-6 gap-1.5 p-2">
      {colors.map((c) => (
        <DropdownMenu.Item
          key={c}
          aria-label={c}
          onSelect={() => onSelect(c)}
          className="flex size-5 items-center justify-center rounded-full text-white ring-offset-2 ring-offset-panel outline-none data-[highlighted]:ring-2 data-[highlighted]:ring-line-strong"
          style={{ background: c }}
        >
          {value === c && <Check size={12} strokeWidth={3} />}
        </DropdownMenu.Item>
      ))}
    </div>
  );
}

export const Context = ContextMenu.Root;
export const ContextTrigger = ContextMenu.Trigger;

export function ContextContent({ className, onKeyDown, ...rest }: ComponentProps<typeof ContextMenu.Content>) {
  return (
    <ContextMenu.Portal>
      <ContextMenu.Content collisionPadding={8} className={cn(surface, className)} onKeyDown={withContainedKeys(onKeyDown)} {...rest} />
    </ContextMenu.Portal>
  );
}

export function ContextItem({ icon, danger, className, children, ...rest }: ComponentProps<typeof ContextMenu.Item> & { icon?: ReactNode; danger?: boolean }) {
  return (
    <ContextMenu.Item className={cn(itemBase, danger && 'text-danger', className)} {...rest}>
      {icon && <span className={cn('flex size-4 items-center justify-center', danger ? 'text-danger' : 'text-ink-3')}>{icon}</span>}
      <span className="flex-1 truncate">{children}</span>
    </ContextMenu.Item>
  );
}

export function ContextSeparator() {
  return <ContextMenu.Separator className="my-1 h-px bg-line" />;
}
