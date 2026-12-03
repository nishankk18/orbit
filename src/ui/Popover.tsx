import { Popover as P } from 'radix-ui';
import type { ComponentProps } from 'react';

import { cn } from '../lib/cn';
import { withContainedKeys } from './layer';

export const Popover = P.Root;
export const PopoverTrigger = P.Trigger;
export const PopoverAnchor = P.Anchor;
export const PopoverClose = P.Close;

export function PopoverContent({ className, align = 'start', sideOffset = 4, onKeyDown, ...rest }: ComponentProps<typeof P.Content>) {
  return (
    <P.Portal>
      <P.Content
        align={align}
        sideOffset={sideOffset}
        collisionPadding={8}
        className={cn('z-50 rounded-xl border border-line bg-panel text-[13px] text-ink shadow-pop outline-none animate-pop', className)}
        onKeyDown={withContainedKeys(onKeyDown)}
        {...rest}
      />
    </P.Portal>
  );
}
