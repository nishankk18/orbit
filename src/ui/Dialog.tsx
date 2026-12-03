import { Dialog as D } from 'radix-ui';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';

import { cn } from '../lib/cn';
import { containKeys } from './layer';

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  className,
  hideTitle,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  className?: string;
  hideTitle?: boolean;
}) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-overlay animate-in" />
        <D.Content
          // Radix would focus the first tabbable element, the close button, and ring it. Fields
          // with autoFocus already have focus by now; otherwise start on the dialog itself.
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            const el = e.currentTarget as HTMLElement;
            if (!el.contains(document.activeElement)) el.focus();
          }}
          onKeyDown={containKeys}
          className={cn(
            'fixed top-[12vh] left-1/2 z-50 flex max-h-[80vh] w-[calc(100vw-32px)] max-w-lg -translate-x-1/2 flex-col rounded-2xl border border-line bg-panel shadow-pop outline-none animate-pop',
            className,
          )}
        >
          <div className={cn('flex items-start gap-3 px-5 pt-4', hideTitle && 'sr-only')}>
            <div className="flex-1">
              <D.Title className="text-[15px] font-semibold text-ink">{title}</D.Title>
              {description ? <D.Description className="mt-0.5 text-[13px] text-ink-3">{description}</D.Description> : <D.Description className="sr-only">{String(title)}</D.Description>}
            </div>
            <D.Close className="-mr-1.5 rounded-md p-1 text-ink-3 hover:bg-hover hover:text-ink" aria-label="Close">
              <X size={16} />
            </D.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {footer && <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = 'Confirm',
  danger,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      footer={
        <>
          <button className="h-8 rounded-lg border border-line px-3 text-[13px] font-medium hover:bg-hover" onClick={() => onOpenChange(false)}>
            Cancel
          </button>
          <button
            autoFocus
            className={cn('h-8 rounded-lg px-3 text-[13px] font-medium text-white', danger ? 'bg-danger hover:opacity-90' : 'bg-accent hover:bg-accent-hover')}
            onClick={() => {
              onConfirm();
              onOpenChange(false);
            }}
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      <div className="text-[13px] text-ink-2">{description}</div>
    </Dialog>
  );
}
