import { Fragment } from 'react';

import { Kbd } from '../../ui/misc';
import { formatBinding } from './keys';

/** One binding as key caps; a sequence reads "G then H". Decorative: pair it with a text label. */
export function KeyCaps({ binding, size = 'md' }: { binding: string; size?: 'sm' | 'md' }) {
  const presses = formatBinding(binding);
  return (
    <span className="inline-flex items-center gap-1" aria-hidden>
      {presses.map((caps, i) => (
        <Fragment key={i}>
          {i > 0 && <span className="text-[11px] text-ink-4">then</span>}
          <span className="inline-flex items-center gap-0.5">
            {caps.map((cap) => (
              <Kbd key={cap} className={size === 'md' ? 'min-w-[20px] text-[11px]' : undefined}>
                {cap}
              </Kbd>
            ))}
          </span>
        </Fragment>
      ))}
    </span>
  );
}
