import { forwardRef, type InputHTMLAttributes, type TextareaHTMLAttributes } from 'react';

import { cn } from '../lib/cn';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...rest }, ref) {
  return (
    <input
      ref={ref}
      className={cn(
        'h-8 w-full rounded-lg border border-line bg-panel px-2.5 text-[13px] text-ink placeholder:text-ink-4 transition-colors outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 pointer-coarse:text-base',
        className,
      )}
      {...rest}
    />
  );
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...rest }, ref) {
  return (
    <textarea
      ref={ref}
      className={cn(
        'w-full rounded-lg border border-line bg-panel px-2.5 py-2 text-[13px] text-ink placeholder:text-ink-4 outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 pointer-coarse:text-base',
        className,
      )}
      {...rest}
    />
  );
});

export function Label({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn('mb-1 text-xs font-medium text-ink-2', className)}>{children}</div>;
}
